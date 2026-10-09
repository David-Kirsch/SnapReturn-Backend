/**
 * Seeds the SnapReturn Assistant's help articles into Firestore, under the
 * `assistantKnowledge` collection (read by assistant.js -> search_help).
 *
 * Safe to re-run: each article has a fixed doc ID, so running it again
 * updates the articles instead of duplicating them. Articles you add later
 * in the Firestore console (any other doc ID) are left alone.
 *
 * Article fields: title, content (plain text), keywords (array of words
 * people might use), active (set false to hide one without deleting it).
 * The assistant picks up edits within about five minutes, no redeploy.
 *
 * You normally don't need this: assistant.js seeds the collection itself
 * the first time it finds it empty. Use this to re-apply edited articles.
 *
 * Usage (needs local credentials: `gcloud auth application-default login`):
 *   GOOGLE_CLOUD_PROJECT=snapreturn-2026 node seed_assistant_knowledge.js
 */
const admin = require("firebase-admin/app");
const {getFirestore} = require("firebase-admin/firestore");

admin.initializeApp();
const db = getFirestore();

const {ARTICLES} = require("./assistant_knowledge_seed");

/**
 * Writes every article, overwriting the seeded doc IDs only.
 * @return {Promise<void>} Resolves when done.
 */
async function main() {
  const batch = db.batch();
  for (const article of ARTICLES) {
    const {id, ...fields} = article;
    batch.set(db.collection("assistantKnowledge").doc(id), {
      ...fields,
      active: true,
      source: "seed_v1",
      updatedAt: Date.now(),
    });
  }
  await batch.commit();
  console.log(`Seeded ${ARTICLES.length} assistant articles.`);
}

main().catch((err) => {
  console.error("Seed script failed:", err);
  process.exit(1);
});
