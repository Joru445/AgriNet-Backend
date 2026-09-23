import { db } from "../../config/firebase.js";
import { FieldValue } from "firebase-admin/firestore";
import { createGroupError } from "./groupHelpers.js";

const groupsRef = db.collection("groups");

// ============================================================
// GROUP CRUD
// ============================================================

/**
 * Create a new group.
 * Protected fields (createdBy, createdAt, updatedAt) are set by the service,
 * not by the caller.
 *
 * @param {Object} params
 * @param {string} params.name
 * @param {string} [params.description]
 * @param {string} [params.imageUrl]
 * @param {string} params.createdBy - uid of the creating admin
 * @returns {Promise<Object>}
 */
export async function createGroup({ name, description, imageUrl, createdBy }) {
  if (!name || typeof name !== "string" || !name.trim()) {
    throw createGroupError("Group name is required", 400);
  }
  if (!createdBy) {
    throw createGroupError("createdBy is required", 400);
  }

  const data = {
    name: name.trim(),
    description: (description || "").trim(),
    imageUrl: imageUrl || null,
    active: true,
    createdBy,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };

  const ref = await groupsRef.add(data);

  return { id: ref.id, ...data };
}

/**
 * Get a single group by ID.
 * @param {string} groupId
 * @returns {Promise<Object|null>}
 */
export async function getGroup(groupId) {
  if (!groupId) throw createGroupError("groupId is required", 400);

  const snap = await groupsRef.doc(groupId).get();
  if (!snap.exists) return null;

  return { id: snap.id, ...snap.data() };
}

/**
 * List all groups, optionally filtered by active status.
 * @param {Object} [options]
 * @param {boolean} [options.active] - filter by active status
 * @returns {Promise<Object[]>}
 */
export async function listGroups({ active } = {}) {
  let query = groupsRef.orderBy("createdAt", "desc");

  if (typeof active === "boolean") {
    query = groupsRef.where("active", "==", active).orderBy("createdAt", "desc");
  }

  const snap = await query.get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

/**
 * Update a group. Only caller-specified fields are updated;
 * protected fields (createdBy, createdAt) cannot be changed.
 *
 * @param {string} groupId
 * @param {Object} updates
 * @param {string} [updates.name]
 * @param {string} [updates.description]
 * @param {string} [updates.imageUrl]
 * @param {boolean} [updates.active]
 * @returns {Promise<Object>}
 */
export async function updateGroup(groupId, updates) {
  if (!groupId) throw createGroupError("groupId is required", 400);

  const allowed = ["name", "description", "imageUrl", "active"];
  const sanitized = {};
  for (const key of allowed) {
    if (updates[key] !== undefined) sanitized[key] = updates[key];
  }

  if (Object.keys(sanitized).length === 0) {
    throw createGroupError("No valid fields to update", 400);
  }

  sanitized.updatedAt = FieldValue.serverTimestamp();

  const ref = groupsRef.doc(groupId);
  const snap = await ref.get();
  if (!snap.exists) throw createGroupError("Group not found", 404);

  await ref.update(sanitized);

  return { id: groupId, ...snap.data(), ...sanitized };
}

/**
 * Delete a group.
 * @param {string} groupId
 * @returns {Promise<boolean>}
 */
export async function deleteGroup(groupId) {
  if (!groupId) throw createGroupError("groupId is required", 400);

  const ref = groupsRef.doc(groupId);
  const snap = await ref.get();
  if (!snap.exists) throw createGroupError("Group not found", 404);

  await ref.delete();
  return true;
}
