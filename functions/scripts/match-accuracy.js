/**
 * Accuracy test for product matching: runs a list of real purchases
 * through the exact matching code the app uses after a scan
 * (matchReceiptItem -- product identification, store-located Google
 * Shopping search, sellers check, scoring) and reports how often the
 * right product was found at the right store.
 *
 * Usage (from snapreturn-backend/functions):
 *   node scripts/match-accuracy.js [cases.json] [--verbose]
 * Default cases file: scripts/match-test-cases.json. Reads API keys from
 * functions/.env. Optional: `gcloud auth application-default login` lets
 * it use (and fill) the same Firestore caches as production; without it
 * the cache reads just fail and every lookup runs live.
 *
 * Each case:
 *   store        store name exactly as on the receipt ("Home Depot")
 *   address      store address from the receipt   } either one, for the
 *   zip          or a ZIP code near the store      } search location
 *   itemName     the item name the scan produced
 *   brand        brand (optional)
 *   price        what was paid
 *   receiptLine  the line as printed (optional)
 *   upc          barcode, if printed / scanned (optional)
 *   expect       words the right product's title must contain
 *   reject       words that mean it's the wrong product (optional)
 *
 * Costs real API calls (one Gemini lookup + a few DataForSEO tasks per
 * case), so keep the list to the 30-50 purchases that matter.
 */
const fs = require("fs");
const path = require("path");

const STORE_RADIUS_METERS = 5000;
const AREA_RADIUS_METERS = 20000;

/**
 * Loads KEY=VALUE lines from a .env file into process.env.
 * @param {string} file - Path to the .env file.
 */
function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m || process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
}

process.env.SNAPRETURN_TEST_HARNESS = "1";
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || "snapreturn-2026";
loadEnv(path.join(__dirname, "..", ".env"));

const verbose = process.argv.includes("--verbose");
const casesFile = process.argv.slice(2).find((a) => !a.startsWith("--")) ||
  path.join(__dirname, "match-test-cases.json");

/**
 * Runs one case.
 * @param {Object} t - Test-case helpers ({matchReceiptItem, ...}).
 * @param {Object} c - The case.
 * @param {number} i - Index.
 * @return {Promise<Object>} {verdict, title, status, seconds}.
 */
async function runCase(t, c, i) {
  let point = null;
  let radius = STORE_RADIUS_METERS;
  if (c.address) point = await t.geocodeAddress(c.address);
  if (!point && c.zip) {
    point = await t.geocodePostalCode(c.zip, "US");
    radius = AREA_RADIUS_METERS;
  }
  const loc = {
    locationCode: 2840,
    languageCode: "en",
    countryIso: "US",
    countryName: "United States",
    searchLocation: point ?
      `${point.lat.toFixed(6)},${point.lng.toFixed(6)},${radius}` : 2840,
  };
  const item = {
    id: `test-${i}`,
    itemName: c.itemName,
    brand: c.brand || null,
    unitPrice: Number(c.price) || 0,
    receiptLineText: c.receiptLine || null,
    storeItemNumber: c.upc || null,
    blacklistedProductIds: [],
  };
  const started = Date.now();
  const res = await t.matchReceiptItem(item, c.store, loc);
  const seconds = Math.round((Date.now() - started) / 1000);
  const title = res.match ? String(res.match.title || "") : "";
  const lower = title.toLowerCase();
  const titleOk = res.match &&
    (c.expect || []).every((w) => lower.includes(String(w).toLowerCase())) &&
    !(c.reject || []).some((w) => {
      const word = String(w).toLowerCase();
      // "+" must stand alone ("Thermostat + Trim"), not inside "USB-C+".
      return word === "+" ? /(^|\s)\+(\s|$)/.test(lower) :
        lower.includes(word);
    });
  let verdict;
  if (!res.match) {
    verdict = "NOT FOUND";
  } else if (!titleOk) {
    verdict = res.status === "matched" ?
      "WRONG (auto-tracked!)" : "WRONG (asks user)";
  } else {
    verdict = res.status === "matched" ? "CORRECT (auto)" :
      "CORRECT (asks user)";
  }
  return {verdict, title, status: res.status, seconds,
    location: point ? "store/zip" : "country"};
}

/**
 * Runs every case and prints the report.
 * @return {Promise<void>} Resolves when done.
 */
async function main() {
  const cases = JSON.parse(fs.readFileSync(casesFile, "utf8"));
  const t = require("../index.js").__test;
  if (!t) throw new Error("Test hooks missing from index.js");

  const log = console.log;
  const logError = console.error;
  const results = [];
  for (let i = 0; i < cases.length; i++) {
    const c = cases[i];
    process.stdout.write(`[${i + 1}/${cases.length}] ${c.store}: ` +
      `${c.itemName} ... `);
    if (!verbose) {
      // Also hides the "Could not load the default credentials" cache
      // errors when not signed in with gcloud (lookups then just run live).
      console.log = () => {};
      console.error = () => {};
    }
    let r;
    try {
      r = await runCase(t, c, i);
    } catch (err) {
      r = {verdict: "ERROR", title: String(err.message || err), seconds: 0};
    } finally {
      console.log = log;
      console.error = logError;
    }
    log(`${r.verdict} (${r.seconds}s)${r.title ? ` -> "${r.title}"` : ""}`);
    results.push(Object.assign({store: c.store, item: c.itemName}, r));
  }

  const count = (prefix) =>
    results.filter((r) => r.verdict.startsWith(prefix)).length;
  const total = results.length;
  const correct = count("CORRECT");
  const auto = count("CORRECT (auto)");
  const wrongAuto = count("WRONG (auto");
  const wrongAsk = count("WRONG (asks");
  const missed = count("NOT FOUND");
  const errors = count("ERROR");
  const p = (n) => total ? `${Math.round((n / total) * 100)}%` : "-";
  log("\n================ RESULTS ================");
  log(`Correct product found:  ${correct}/${total} = ${p(correct)}` +
    `   (target 90%)`);
  log(`  tracked automatically: ${auto}`);
  log(`  asked user to confirm: ${correct - auto}`);
  log(`Wrong, tracked automatically: ${wrongAuto}  <- must be 0`);
  log(`Wrong, but user is asked:     ${wrongAsk}`);
  log(`Not found:                    ${missed}`);
  if (errors) log(`Errors:                       ${errors}`);

  const stores = Array.from(new Set(results.map((r) => r.store)));
  log("\nBy store:");
  for (const s of stores) {
    const rs = results.filter((r) => r.store === s);
    const ok = rs.filter((r) => r.verdict.startsWith("CORRECT")).length;
    log(`  ${s.padEnd(20)} ${ok}/${rs.length}`);
  }
  const misses = results.filter((r) => !r.verdict.startsWith("CORRECT"));
  if (misses.length) {
    log("\nTo look at:");
    misses.forEach((r) => log(`  [${r.verdict}] ${r.store}: ${r.item}` +
      `${r.title ? ` -> "${r.title}"` : ""}`));
  }
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
