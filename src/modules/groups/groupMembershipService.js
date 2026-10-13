import { db } from "../../config/firebase.js";
import { FieldValue } from "firebase-admin/firestore";
import { getGroupMembershipId, getGroupManagerId, createGroupError } from "./groupHelpers.js";

const membershipsRef = db.collection("group-memberships");
const slotsRef = db.collection("group-member-slots");
const groupsRef = db.collection("groups");
const usersRef = db.collection("users");

// One active/pending affiliation per account. The slot is read and written in
// the same Firestore transaction as each membership: concurrent approval,
// direct-add, or manager assignment cannot grant two different groups.
// Historical memberships must be reconciled before enabling new writes.
export function membershipSlotRef(userId) { return slotsRef.doc(userId); }
export function membershipRecordRef(groupId, userId) {
  return membershipsRef.doc(getGroupMembershipId(groupId, userId));
}

function assertSlot(slot, groupId) {
  if (slot.exists && slot.data().groupId !== groupId) {
    throw createGroupError("This account already belongs to or has an application with another group. Leave or cancel that affiliation first.", 409);
  }
}

function assertEligible(userSnap, { farmersOnly = true } = {}) {
  if (!userSnap.exists) throw createGroupError("User not found", 404);
  const user = userSnap.data();
  if (user.status === "suspended" || user.disabled === true) throw createGroupError("Suspended accounts are not eligible", 403);
  if (farmersOnly && user.role !== "farmer") throw createGroupError("Only farmers can join as ordinary members", 403);
}

function newMembership(groupId, userId, status, actor, origin) {
  return {
    groupId, userId, status, source: origin,
    appliedAt: FieldValue.serverTimestamp(),
    reviewedAt: status === "approved" ? FieldValue.serverTimestamp() : null,
    reviewedBy: status === "approved" ? actor : null,
  };
}

async function checkLegacyAffiliation(userId, groupId) {
  // Fail closed for old records predating group-member-slots. A separate
  // migration creates slots for existing accounts and reports conflicts.
  const snap = await membershipsRef.where("userId", "==", userId).get();
  if (snap.docs.some((doc) => doc.data().groupId !== groupId && ["approved", "pending"].includes(doc.data().status))) {
    throw createGroupError("Existing membership or application in another group. Contact an administrator.", 409);
  }
}

export async function applyToGroup(groupId, userId) {
  if (!groupId || !userId) throw createGroupError("groupId and userId are required", 400);
  await checkLegacyAffiliation(userId, groupId);
  const groupRef = groupsRef.doc(groupId);
  const userRef = usersRef.doc(userId);
  const memberRef = membershipRecordRef(groupId, userId);
  const slotRef = membershipSlotRef(userId);
  return db.runTransaction(async (tx) => {
    const [group, user, member, slot] = await Promise.all([
      tx.get(groupRef), tx.get(userRef), tx.get(memberRef), tx.get(slotRef),
    ]);
    if (!group.exists) throw createGroupError("Group not found", 404);
    if (group.data().active === false) throw createGroupError("Group is inactive", 409);
    assertEligible(user);
    assertSlot(slot, groupId);
    if (member.exists && ["approved", "pending"].includes(member.data().status)) {
      throw createGroupError(member.data().status === "approved" ? "Already a member of this group" : "An application already exists", 409);
    }
    const membership = newMembership(groupId, userId, "pending", null, "application");
    if (member.exists) tx.set(memberRef, membership);
    else tx.create(memberRef, membership);
    tx.set(slotRef, { userId, groupId, status: "pending", updatedAt: FieldValue.serverTimestamp() });
    return { id: memberRef.id, ...membership };
  });
}

export async function approveApplication(groupId, userId, reviewedBy) {
  return reviewApplication(groupId, userId, "approved", reviewedBy);
}
export async function rejectApplication(groupId, userId, reviewedBy) {
  return reviewApplication(groupId, userId, "rejected", reviewedBy);
}

async function reviewApplication(groupId, userId, nextStatus, reviewedBy) {
  if (!groupId || !userId || !reviewedBy) throw createGroupError("Missing membership review fields", 400);
  if (nextStatus === "approved") await checkLegacyAffiliation(userId, groupId);
  const memberRef = membershipRecordRef(groupId, userId);
  const slotRef = membershipSlotRef(userId);
  const groupRef = groupsRef.doc(groupId);
  return db.runTransaction(async (tx) => {
    const [member, slot, group] = await Promise.all([tx.get(memberRef), tx.get(slotRef), tx.get(groupRef)]);
    if (!member.exists) throw createGroupError("Application not found", 404);
    if (member.data().status !== "pending") throw createGroupError("Application was already reviewed", 409);
    if (!group.exists || group.data().active === false) throw createGroupError("Group is inactive", 409);
    assertSlot(slot, groupId);
    const changes = { status: nextStatus, reviewedAt: FieldValue.serverTimestamp(), reviewedBy };
    tx.update(memberRef, changes);
    if (nextStatus === "approved") tx.set(slotRef, { userId, groupId, status: "approved", updatedAt: FieldValue.serverTimestamp() });
    else if (slot.exists && slot.data().groupId === groupId) tx.delete(slotRef);
    return { id: memberRef.id, ...member.data(), status: nextStatus, reviewedBy };
  });
}

/** Authorized manager directly adds an eligible farmer, without an application. */
export async function addGroupMember(groupId, userId, addedBy) {
  if (!groupId || !userId || !addedBy) throw createGroupError("Missing group, user or actor", 400);
  await checkLegacyAffiliation(userId, groupId);
  const memberRef = membershipRecordRef(groupId, userId);
  const slotRef = membershipSlotRef(userId);
  return db.runTransaction(async (tx) => {
    const [group, user, member, slot] = await Promise.all([
      tx.get(groupsRef.doc(groupId)), tx.get(usersRef.doc(userId)), tx.get(memberRef), tx.get(slotRef),
    ]);
    if (!group.exists || group.data().active === false) throw createGroupError("Group is inactive or missing", 409);
    assertEligible(user);
    assertSlot(slot, groupId);
    if (member.exists && member.data().status === "approved") throw createGroupError("Already a member", 409);
    const record = {
      ...(member.exists ? member.data() : newMembership(groupId, userId, "approved", addedBy, "direct_add")),
      status: "approved", source: "direct_add", reviewedBy: addedBy,
      reviewedAt: FieldValue.serverTimestamp(),
    };
    tx.set(memberRef, record);
    tx.set(slotRef, { userId, groupId, status: "approved", updatedAt: FieldValue.serverTimestamp() });
    return { id: memberRef.id, ...record };
  });
}

export async function removeGroupMember(groupId, userId, removedBy) {
  if (!groupId || !userId || !removedBy) throw createGroupError("Missing member removal fields", 400);
  const memberRef = membershipRecordRef(groupId, userId);
  const slotRef = membershipSlotRef(userId);
  const managerRef = db.collection("group-managers").doc(getGroupManagerId(groupId, userId));
  return db.runTransaction(async (tx) => {
    const [member, slot, manager] = await Promise.all([tx.get(memberRef), tx.get(slotRef), tx.get(managerRef)]);
    if (!member.exists || member.data().status !== "approved") throw createGroupError("Active membership not found", 409);
    if (manager.exists && manager.data().active === true) {
      throw createGroupError("Remove this person's manager role before removing their membership", 409);
    }
    tx.update(memberRef, { status: "removed", reviewedAt: FieldValue.serverTimestamp(), reviewedBy: removedBy });
    if (slot.exists && slot.data().groupId === groupId) tx.delete(slotRef);
    return { id: memberRef.id, ...member.data(), status: "removed" };
  });
}

export async function getMembership(groupId, userId) {
  const snap = await membershipRecordRef(groupId, userId).get();
  return snap.exists ? { id: snap.id, ...snap.data() } : null;
}
export async function getGroupMembers(groupId) {
  const snap = await membershipsRef.where("groupId", "==", groupId).where("status", "==", "approved").orderBy("appliedAt", "desc").get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}
export async function getGroupApplications(groupId) {
  const snap = await membershipsRef.where("groupId", "==", groupId).where("status", "==", "pending").orderBy("appliedAt", "desc").get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}
export async function getUserMemberships(userId) {
  const snap = await membershipsRef.where("userId", "==", userId).orderBy("appliedAt", "desc").get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}
export async function getApprovedMembershipsForUser(userId) {
  const snap = await membershipsRef.where("userId", "==", userId).where("status", "==", "approved").get();
  const groups = await Promise.all(snap.docs.map((d) => groupsRef.doc(d.data().groupId).get()));
  return groups.filter((g) => g.exists).map((g) => ({
    groupId: g.id, groupName: g.data().name, groupImageUrl: g.data().imageUrl, status: "approved",
  }));
}
export async function getGroupMemberCount(groupId) {
  const snap = await membershipsRef.where("groupId", "==", groupId).where("status", "==", "approved").count().get();
  return snap.data().count;
}
