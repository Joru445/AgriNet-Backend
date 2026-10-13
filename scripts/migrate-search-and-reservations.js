/**
 * Backfill search keys and pre-existing standard inquiry stock reservations.
 * DRY RUN IS THE DEFAULT. Operate during a write-maintenance window and
 * export/backup Firestore before running --apply.
 *
 * cd backend
 * node scripts/migrate-search-and-reservations.js
 * node scripts/migrate-search-and-reservations.js --apply
 */
import { db } from "../src/config/firebase.js";

const APPLY = process.argv.includes("--apply");
const ACTIVE = new Set(["accepted", "ongoing", "awaiting_proof", "proof_submitted"]);
const normal = (s) => String(s || "").trim().toLowerCase();
const changes = [];
const reserves = new Map();
let problems = 0;

for (const col of ["users", "farmers"]) {
  for await (const doc of db.collection(col).stream()) {
    const obj = doc.data();
    const update = {};
    if (obj.fullname != null && obj.fullnameLower !== normal(obj.fullname)) {
      update.fullnameLower = normal(obj.fullname);
    }
    if (obj.username != null && obj.usernameLower !== normal(obj.username)) {
      update.usernameLower = normal(obj.username);
    }
    if (Object.keys(update).length) changes.push({ ref: doc.ref, update });
  }
}
for await (const inquiry of db.collection("inquiries").stream()) {
  const obj = inquiry.data();
  if ((obj.type === "standard" || !obj.type) && ACTIVE.has(obj.status) && obj.productId) {
    const n = Number(obj.quantity);
    if (!Number.isFinite(n) || n <= 0) {
      console.error(`Invalid active inquiry quantity: ${inquiry.id}`);
      problems++;
      continue;
    }
    reserves.set(obj.productId, (reserves.get(obj.productId) || 0) + n);
  }
}
for await (const product of db.collection("products").stream()) {
  const data = product.data();
  const reservedStock = reserves.get(product.id) || 0;
  const stock = Number(data.stock ?? 0);
  if (reservedStock > stock || !Number.isFinite(stock)) {
    console.error(`Cannot migrate ${product.id}: reservations=${reservedStock}, stock=${stock}`);
    problems++;
    continue;
  }
  if (Number(data.reservedStock ?? 0) !== reservedStock) {
    changes.push({ ref: product.ref, update: { reservedStock } });
  }
}
console.log(JSON.stringify({ dryRun: !APPLY, changes: changes.length, conflicts: problems }, null, 2));
if (problems) {
  console.error("Resolve conflicts before applying the migration.");
  process.exitCode = 1;
} else if (APPLY) {
  for (let i = 0; i < changes.length; i += 200) {
    const batch = db.batch();
    for (const item of changes.slice(i, i + 200)) batch.update(item.ref, item.update);
    await batch.commit();
  }
  console.log("Migration applied. Re-check active inquiries before reopening writes.");
} else {
  console.log("Dry run only. No documents were modified. Pass --apply after backup.");
}
