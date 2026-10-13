/**
 * Backfill exclusive group member slots and missing memberships for active
 * managers from legacy groups. Runs in DRY-RUN mode unless --apply is passed.
 * Usage:
 *   node scripts/migrate-group-slots.js                   # inspect only
 *   node scripts/migrate-group-slots.js --apply            # apply safe rows
 *
 * Run on staging first. Stop and resolve conflicts before production rollout.
 * A service-account credential is required, using the normal backend env.
 */
import { FieldValue } from "firebase-admin/firestore";
import { db } from "../src/config/firebase.js";
import { getGroupMembershipId } from "../src/modules/groups/groupHelpers.js";

const apply = process.argv.includes("--apply");
const affiliations = new Map();
const add = (userId, groupId, reason, sourceId) => {
  if (!userId || !groupId) return;
  if (!affiliations.has(userId)) affiliations.set(userId, new Map());
  const group = affiliations.get(userId);
  if (!group.has(groupId)) group.set(groupId, []);
  group.get(groupId).push({ reason, sourceId });
};
const [members, managers, slots] = await Promise.all([
  db.collection("group-memberships").get(),
  db.collection("group-managers").where("active", "==", true).get(),
  db.collection("group-member-slots").get(),
]);
for (const doc of members.docs) {
  const m = doc.data();
  if (["approved", "pending"].includes(m.status)) add(m.userId, m.groupId, m.status, doc.id);
}
for (const doc of managers.docs) {
  const m = doc.data();
  add(m.userId, m.groupId, "manager", doc.id);
}
for (const doc of slots.docs) {
  const s = doc.data();
  add(doc.id, s.groupId, "existing_slot", doc.id);
}
const conflictEntries = [...affiliations.entries()].filter(([, groups]) => groups.size > 1);
const noncanonical = members.docs.filter((doc) => {
  const m = doc.data();
  return m.groupId && m.userId && doc.id !== getGroupMembershipId(m.groupId, m.userId);
});
console.log(`Mode: ${apply ? "APPLY" : "DRY-RUN"}`);
console.log(`Memberships: ${members.size} | active managers: ${managers.size} | slots: ${slots.size}`);
console.log(`Distinct users: ${affiliations.size} | conflicting accounts: ${conflictEntries.length}`);
console.log(`Legacy noncanonical membership IDs: ${noncanonical.length}`);
for (const [uid, groups] of conflictEntries.slice(0, 100)) {
  console.warn(`[CONFLICT] ${uid}: ${[...groups.keys()].join(", ")}`);
}
for (const doc of noncanonical.slice(0, 20)) console.warn(`[LEGACY-ID] ${doc.id} => ${getGroupMembershipId(doc.data().groupId, doc.data().userId)}`);
if (conflictEntries.length || noncanonical.length) {
  console.error("Resolve all conflicts and noncanonical IDs manually before applying the migration. No writes performed.");
  process.exitCode = 2;
} else if (!apply) {
  console.log("Dry run complete; re-run with --apply only after reviewing staging data.");
} else {
  let migrated = 0;
  for (const [userId, groupMap] of affiliations) {
    const groupId = [...groupMap.keys()][0];
    if (!groupId) continue;
    const entries = groupMap.get(groupId);
    const manager = entries.some((e) => e.reason === "manager");
    const slotRef = db.collection("group-member-slots").doc(userId);
    const memberRef = db.collection("group-memberships").doc(getGroupMembershipId(groupId, userId));
    await db.runTransaction(async (tx) => {
      const [slotSnap, memberSnap] = await Promise.all([tx.get(slotRef), tx.get(memberRef)]);
      if (slotSnap.exists && slotSnap.data().groupId !== groupId) throw new Error(`Slot conflict for ${userId}`);
      if (memberSnap.exists && memberSnap.data().groupId !== groupId) throw new Error(`Membership conflict for ${userId}`);
      // Every active manager must be a member. Pending ordinary applications
      // remain pending unless assignment promoted them to manager.
      const status = manager || memberSnap.data()?.status === "approved" ? "approved" : "pending";
      if (!memberSnap.exists || (manager && memberSnap.data().status !== "approved")) {
        tx.set(memberRef, {
          ...(memberSnap.exists ? memberSnap.data() : { appliedAt: FieldValue.serverTimestamp() }),
          groupId, userId, status, source: manager ? "manager_migration" : "application",
          ...(manager ? { reviewedAt: FieldValue.serverTimestamp(), reviewedBy: "migration" } : {}),
        });
      }
      tx.set(slotRef, { userId, groupId, status, updatedAt: FieldValue.serverTimestamp() });
    });
    migrated++;
    if (migrated % 100 === 0) console.log(`Migrated ${migrated} accounts`);
  }
  console.log(`Completed migration for ${migrated} accounts.`);
}
