/**
 * One-time / repeatable seed script: loads the curated store_policies.json
 * retailer list and writes each entry as a merchant-level return-policy
 * override into Firestore, under the `merchantPolicyOverrides` collection.
 *
 * Companion to the `readMerchantPolicyOverride` change in index.js. Safe to
 * re-run: it's an idempotent upsert (same doc IDs every time).
 *
 * Usage:
 *   node seed_merchant_policy_overrides.js /path/to/store_policies.json
 */
const admin = require("firebase-admin/app");
const {getFirestore} = require("firebase-admin/firestore");
const fs = require("fs");
const path = require("path");

admin.initializeApp();
const db = getFirestore();

// store_policies.json is a US-retailer list today.
const COUNTRY_ISO = "US";

/**
 * Slugifies a value the same way index.js does, so the doc ID this script
 * writes matches the key findReturnPolicyWithGemini reads.
 * @param {string} value - Raw value.
 * @return {string} Slugified value.
 */
function slugify(value) {
  return String(value || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "unknown";
}

/**
 * Seeds every store in `stores` into `merchantPolicyOverrides`.
 * @param {Array<Object>} stores - Parsed store_policies.json contents.
 * @return {Promise<{written: number, skipped: number}>} Write summary.
 */
async function seedStores(stores) {
  let written = 0;
  let skipped = 0;
  const batchSize = 400; // Firestore batch write limit is 500.

  for (let i = 0; i < stores.length; i += batchSize) {
    const chunk = stores.slice(i, i + batchSize);
    const batch = db.batch();

    for (const store of chunk) {
      if (!store.storeName || typeof store.returnWindowDays !== "number") {
        console.warn(
            `Skipping ${store.id || "(no id)"}: missing storeName or ` +
            "returnWindowDays",
        );
        skipped++;
        continue;
      }

      const key = `${COUNTRY_ISO}__${slugify(store.storeName)}`;
      const noteParts = [];
      if (Array.isArray(store.keyRules) && store.keyRules.length > 0) {
        noteParts.push(store.keyRules.join(" "));
      }
      if (store.restockingFeeAlert) noteParts.push(store.restockingFeeAlert);
      if (store.holidayExtensionNote) {
        noteParts.push(store.holidayExtensionNote);
      }

      const receiptRequired = store.receiptRequired !== undefined ?
        store.receiptRequired : null;
      const freeReturnShipping = store.freeReturnShipping !== undefined ?
        store.freeReturnShipping : null;

      const docRef = db.collection("merchantPolicyOverrides").doc(key);
      batch.set(docRef, {
        storeName: store.storeName,
        returnDays: store.returnWindowDays,
        notes: noteParts.length > 0 ? noteParts.join(" ") : null,
        domain: null,
        sourceUrl: null,
        statutoryRights: null,
        receiptRequired: receiptRequired,
        freeReturnShipping: freeReturnShipping,
        source: "store_policies_json_seed_v1",
        seededAt: Date.now(),
      });
      written++;
    }

    await batch.commit();
    console.log(
        `Committed batch ${Math.floor(i / batchSize) + 1} ` +
        `(${chunk.length} stores)`,
    );
  }

  return {written, skipped};
}

/**
 * Entry point: reads the store_policies.json path from argv and seeds it.
 * @return {Promise<void>} Resolves when seeding completes.
 */
async function main() {
  const jsonPath = process.argv[2];
  if (!jsonPath) {
    console.error(
        "Usage: node seed_merchant_policy_overrides.js " +
        "<path-to-store_policies.json>",
    );
    process.exit(1);
  }

  const raw = fs.readFileSync(path.resolve(jsonPath), "utf8");
  const stores = JSON.parse(raw);
  console.log(`Loaded ${stores.length} store policies from ${jsonPath}`);

  const {written, skipped} = await seedStores(stores);
  console.log(`Done. Wrote ${written} overrides, skipped ${skipped}.`);
}

main().catch((err) => {
  console.error("Seed script failed:", err);
  process.exit(1);
});
