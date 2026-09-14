/**
 * Backfill script: Normalize product categories in Firestore.
 *
 * Maps legacy capitalized category values to lowercase normalized values
 * that match the backend ALLOWED_CATEGORIES whitelist.
 *
 * Usage:
 *   cd backend && node scripts/backfill-categories.js [--dry-run]
 *
 * The script reads the FIREBASE_* credentials from backend/.env (same
 * as the main server) so no additional configuration is needed.
 */

import "dotenv/config";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

// ── Category mapping ──────────────────────────────────────────────
// Keys = current Firestore values (capitalized)
// Values = normalized lowercase values matching backend whitelist
const CATEGORY_MAP = {
  Vegetables: "vegetables",
  Fruits: "fruits",
  Grains: "grains",
  "Root Crops": "root-crops",
  Herbs: "herbs",
  Livestock: "livestocks",
  Poultry: "poultry",
  Meat: "meats",
  Seafood: "seafoods",
  Others: "others",
};

// Build reverse lookup: normalized → normalized (identity)
const VALID_NORMALIZED = new Set(Object.values(CATEGORY_MAP));

const DRY_RUN = process.argv.includes("--dry-run");

// ── Firebase init ─────────────────────────────────────────────────
if (!getApps().length) {
  initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n"),
    }),
  });
}

const db = getFirestore();

// ── Main ──────────────────────────────────────────────────────────
async function main() {
  console.log(`\n🔍 Scanning products collection${DRY_RUN ? " (DRY RUN)" : ""}…\n`);

  const snapshot = await db.collection("products").get();
  let updated = 0;
  let skipped = 0;
  let alreadyOk = 0;

  // Process in batches of 500 (Firestore batch limit)
  const BATCH_SIZE = 500;
  let batch = db.batch();
  let batchCount = 0;

  for (const doc of snapshot.docs) {
    const data = doc.data();
    const current = data.category;

    if (!current || typeof current !== "string") {
      console.log(`  ⏭  ${doc.id} — no category or non-string, skipping`);
      skipped++;
      continue;
    }

    // Already normalized?
    if (VALID_NORMALIZED.has(current)) {
      alreadyOk++;
      continue;
    }

    // Can we map it?
    const normalized = CATEGORY_MAP[current];
    if (!normalized) {
      console.log(`  ⚠️  ${doc.id} — unknown category "${current}", skipping`);
      skipped++;
      continue;
    }

    console.log(`  ✏️  ${doc.id} — "${current}" → "${normalized}"`);
    batch.update(doc.ref, { category: normalized });
    batchCount++;
    updated++;

    if (batchCount >= BATCH_SIZE) {
      if (!DRY_RUN) await batch.commit();
      batch = db.batch();
      batchCount = 0;
    }
  }

  // Commit remaining
  if (batchCount > 0 && !DRY_RUN) {
    await batch.commit();
  }

  console.log(`
✅ Done!
   Total products : ${snapshot.size}
   Updated        : ${updated}
   Already correct: ${alreadyOk}
   Skipped        : ${skipped}
${DRY_RUN ? "\n⚠️  DRY RUN — no changes were written.\n" : ""}
Run without --dry-run to apply changes.
`);
}

main().catch((err) => {
  console.error("❌ Backfill failed:", err);
  process.exit(1);
});
