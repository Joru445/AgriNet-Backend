import { db } from "../../config/firebase.js";
import { FieldValue } from "firebase-admin/firestore";
import {
  DEFAULT_MANAGER_PERMISSIONS,
  validateGroupPermissions,
} from "./groupPermissions.js";
import {
  getGroupManagerId,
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

  const userSnapshot = await db.collection("users").doc(userId).get();

  if (!userSnapshot.exists) {
    throw createGroupError("User not found", 404);
  }

  if (userSnapshot.data().status === "suspended") {
    throw createGroupError("Suspended users cannot be assigned as group managers", 400);
  }

  const perms = permissions
    ? validateGroupPermissions(permissions)
    : [...DEFAULT_MANAGER_PERMISSIONS];

  const docId = getGroupManagerId(groupId, userId);
  const ref = managersRef.doc(docId);
  const existing = await ref.get();

  if (existing.exists) {
    const data = existing.data();
    if (data.active) {
      throw createGroupError("User is already a manager of this group", 409);
    }
    // Reactivate with new permissions
    await ref.update({
      active: true,
      permissions: perms,
      assignedBy,
      updatedAt: FieldValue.serverTimestamp(),
    });
    return { id: docId, ...data, active: true, permissions: perms, assignedBy };
  }

  const manager = {
    groupId,
    userId,
    permissions: perms,
    active: true,
    assignedBy,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };

  await ref.set(manager);
  return { id: docId, ...manager };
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
