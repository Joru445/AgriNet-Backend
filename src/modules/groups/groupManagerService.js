import { db } from "../../config/firebase.js";
import { FieldValue } from "firebase-admin/firestore";
import { membershipSlotRef } from "./groupMembershipService.js";
import {
  DEFAULT_MANAGER_PERMISSIONS,
  validateGroupPermissions,
} from "./groupPermissions.js";
import {
  getGroupManagerId,
  getGroupMembershipId,
  createGroupError,
} from "./groupHelpers.js";

const managersRef = db.collection("group-managers");

// ============================================================
// MANAGER QUERIES
// ============================================================

/**
 * Get a specific manager record.
 *
 * @param {string} groupId
 * @param {string} userId
 * @returns {Promise<Object|null>}
 */
export async function getGroupManager(groupId, userId) {
  if (!groupId || !userId) {
    throw createGroupError("groupId and userId are required", 400);
  }

  const docId = getGroupManagerId(groupId, userId);
  const snap = await managersRef.doc(docId).get();

  if (!snap.exists) return null;
  return { id: snap.id, ...snap.data() };
}

/**
 * List all managers for a group.
 *
 * @param {string} groupId
 * @returns {Promise<Object[]>}
 */
export async function getGroupManagers(groupId) {
  if (!groupId) throw createGroupError("groupId is required", 400);

  const snap = await managersRef
    .where("groupId", "==", groupId)
    .where("active", "==", true)
    .get();

  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

/**
 * List all groups a user manages.
 *
 * @param {string} userId
 * @returns {Promise<Object[]>}
 */
export async function getUserManagedGroups(userId) {
  if (!userId) throw createGroupError("userId is required", 400);

  const snap = await managersRef
    .where("userId", "==", userId)
    .where("active", "==", true)
    .get();

  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

// ============================================================
// MANAGER ASSIGNMENT
// ============================================================

/**
 * Assign a user as manager of a group.
 * If the manager was previously deactivated, reactivates with new permissions.
 *
 * @param {string} groupId
 * @param {string} userId - user to assign as manager
 * @param {string} assignedBy - admin uid making the assignment
 * @param {string[]} [permissions] - optional custom permissions
 * @returns {Promise<Object>}
 */
export async function assignGroupManager(groupId, userId, assignedBy, permissions) {
  if (!groupId || !userId) {
    throw createGroupError("groupId and userId are required", 400);
  }
  if (!assignedBy) {
    throw createGroupError("assignedBy is required", 400);
  }

  // A group manager may have ANY platform role. Assigning a manager always
  // creates or restores an approved membership in the SAME atomic transaction.
  const legacy = await db.collection("group-memberships").where("userId", "==", userId).get();
  if (legacy.docs.some((d) => d.data().groupId !== groupId && ["approved", "pending"].includes(d.data().status))) {
    throw createGroupError("Existing group affiliation must be resolved before assigning manager", 409);
  }
  const perms = permissions ? validateGroupPermissions(permissions) : [...DEFAULT_MANAGER_PERMISSIONS];
  const ref = managersRef.doc(getGroupManagerId(groupId, userId));
  const memberRef = db.collection("group-memberships").doc(getGroupMembershipId(groupId, userId));
  const slotRef = membershipSlotRef(userId);
  const result = await db.runTransaction(async (tx) => {
    const [user, group, manager, member, slot] = await Promise.all([
      tx.get(db.collection("users").doc(userId)),
      tx.get(db.collection("groups").doc(groupId)),
      tx.get(ref), tx.get(memberRef), tx.get(slotRef),
    ]);
    if (!user.exists) throw createGroupError("User not found", 404);
    if (user.data().status === "suspended") throw createGroupError("Suspended accounts cannot manage groups", 403);
    if (!group.exists || group.data().active === false) throw createGroupError("Group is inactive or missing", 409);
    if (slot.exists && slot.data().groupId !== groupId) throw createGroupError("This account already belongs to another group", 409);
    if (manager.exists && manager.data().active === true) throw createGroupError("User is already a manager of this group", 409);
    const managerRecord = {
      ...(manager.exists ? manager.data() : { createdAt: FieldValue.serverTimestamp() }),
      groupId, userId, active: true, permissions: perms, assignedBy,
      updatedAt: FieldValue.serverTimestamp(),
    };
    tx.set(ref, managerRecord);
    tx.set(memberRef, {
      ...(member.exists ? member.data() : { appliedAt: FieldValue.serverTimestamp() }),
      groupId, userId, status: "approved", source: "manager_assignment",
      reviewedBy: assignedBy, reviewedAt: FieldValue.serverTimestamp(),
    });
    tx.set(slotRef, { groupId, userId, status: "approved", updatedAt: FieldValue.serverTimestamp() });
    return { id: ref.id, ...managerRecord };
  });
  return result;
}

// ============================================================
// MANAGER PERMISSIONS
// ============================================================

/**
 * Update a manager's permissions.
 *
 * @param {string} groupId
 * @param {string} userId
 * @param {string[]} permissions
 * @returns {Promise<Object>}
 */
export async function updateManagerPermissions(groupId, userId, permissions) {
  if (!groupId || !userId) {
    throw createGroupError("groupId and userId are required", 400);
  }

  const perms = validateGroupPermissions(permissions);

  const docId = getGroupManagerId(groupId, userId);
  const ref = managersRef.doc(docId);
  const snap = await ref.get();

  if (!snap.exists) throw createGroupError("Manager not found", 404);

  const data = snap.data();
  if (!data.active) throw createGroupError("Manager is inactive", 400);

  await ref.update({
    permissions: perms,
    updatedAt: FieldValue.serverTimestamp(),
  });

  return { id: docId, ...data, permissions: perms };
}

// ============================================================
// MANAGER REMOVAL
// ============================================================

/**
 * Remove a manager from a group (soft-delete by setting active: false).
 *
 * @param {string} groupId
 * @param {string} userId
 * @returns {Promise<Object>}
 */
export async function removeGroupManager(groupId, userId) {
  if (!groupId || !userId) {
    throw createGroupError("groupId and userId are required", 400);
  }

  const docId = getGroupManagerId(groupId, userId);
  const ref = managersRef.doc(docId);
  const snap = await ref.get();

  if (!snap.exists) throw createGroupError("Manager not found", 404);

  const data = snap.data();
  if (!data.active) throw createGroupError("Manager is already inactive", 400);

  await ref.update({
    active: false,
    updatedAt: FieldValue.serverTimestamp(),
  });

  return { id: docId, ...data, active: false };
}

// ============================================================
// PERMISSION CHECK
// ============================================================

/**
 * Check whether a user has a specific permission for a group.
 * Returns false if the user is not an active manager or lacks the permission.
 *
 * @param {string} groupId
 * @param {string} userId
 * @param {string} permission
 * @returns {Promise<boolean>}
 */
export async function checkManagerPermission(groupId, userId, permission) {
  const manager = await getGroupManager(groupId, userId);
  if (!manager || !manager.active) return false;
  return manager.permissions.includes(permission);
}
