/**
 * Prints product-matching accuracy per store from the "matchEvents"
 * collection (written by matchReceiptItemsOnScan and recordMatchOutcomes).
 *
 * Usage (from snapreturn-backend/functions):
 *   gcloud auth application-default login   # once
 *   node scripts/match-stats.js [days=30]
 *
 * Definitions, per scanned Pro item:
 *   correct  = auto-matched and never re-matched by the user
 *            + suggestion the user confirmed ("Yes, track it")
 *   wrong    = auto-matched but the user later re-matched it
 *            + suggestion the user rejected and replaced
 *   missed   = not found (whether or not the user found it themselves)
 *   accuracy = correct / all items   (the 90% target)
 *   auto precision = (auto-matched - auto wrong) / auto-matched
 *     (how often an item tracked WITHOUT asking was right)
 */
const admin = require("firebase-admin");

admin.initializeApp({projectId: "snapreturn-2026"});

/**
 * Formats a ratio as a percentage, or "-" when there's nothing to divide.
 * @param {number} n - Numerator.
 * @param {number} d - Denominator.
 * @return {string} e.g. "92%".
 */
function pct(n, d) {
  return d > 0 ? `${Math.round((n / d) * 100)}%` : "-";
}

/**
 * Loads events and prints the per-store table.
 * @return {Promise<void>} Resolves when printed.
 */
async function main() {
  const days = Number(process.argv[2]) || 30;
  const since = Date.now() - days * 24 * 60 * 60 * 1000;
  const snap = await admin.firestore().collection("matchEvents")
      .where("createdAt", ">=", since).get();

  const byStore = new Map();
  const row = (store) => {
    if (!byStore.has(store)) {
      byStore.set(store, {
        auto_matched: 0, suggested: 0, not_found: 0, auto_wrong: 0,
        suggestion_correct: 0, suggestion_wrong: 0, found_manually: 0,
      });
    }
    return byStore.get(store);
  };
  snap.forEach((doc) => {
    const e = doc.data();
    const r = row(e.store || "unknown");
    if (r[e.outcome] !== undefined) r[e.outcome]++;
  });

  const total = row("ALL STORES");
  for (const [store, r] of byStore) {
    if (store === "ALL STORES") continue;
    for (const k of Object.keys(r)) total[k] += r[k];
  }

  const lines = [];
  const header = ["store", "items", "auto", "auto wrong", "suggested",
    "sugg. yes", "sugg. no", "not found", "accuracy", "auto precision"];
  const sorted = Array.from(byStore.entries()).sort((a, b) =>
    (a[0] === "ALL STORES") - (b[0] === "ALL STORES") ||
    (b[1].auto_matched + b[1].suggested + b[1].not_found) -
    (a[1].auto_matched + a[1].suggested + a[1].not_found));
  for (const [store, r] of sorted) {
    const items = r.auto_matched + r.suggested + r.not_found;
    if (items === 0) continue;
    const correct = (r.auto_matched - r.auto_wrong) + r.suggestion_correct;
    lines.push([store, items, r.auto_matched, r.auto_wrong, r.suggested,
      r.suggestion_correct, r.suggestion_wrong, r.not_found,
      pct(correct, items), pct(r.auto_matched - r.auto_wrong,
          r.auto_matched)]);
  }
  const widths = header.map((h, i) => Math.max(h.length,
      ...lines.map((l) => String(l[i]).length)));
  const fmt = (cells) => cells.map((c, i) =>
    String(c).padEnd(widths[i])).join("  ");
  console.log(`Product matching, last ${days} days ` +
    `(${snap.size} events)\n`);
  console.log(fmt(header));
  console.log(widths.map((w) => "-".repeat(w)).join("  "));
  lines.forEach((l) => console.log(fmt(l)));
  console.log("\naccuracy = (auto - auto wrong + sugg. yes) / items. " +
    "Target: 90%.");
  console.log("Suggestions still waiting on the user count as not yet " +
    "correct.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
