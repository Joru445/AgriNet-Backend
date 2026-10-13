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

  // Use an authoritative transaction so a concurrent application or manager
  // assignment cannot race with group deletion. Retired records are then
  // removed in batches; active group affiliations block deletion entirely.
  const ref = groupsRef.doc(groupId);
  const { members, managers } = await db.runTransaction(async (tx) => {
    const [group, memberships, assignments] = await Promise.all([
      tx.get(ref),
      tx.get(db.collection("group-memberships").where("groupId", "==", groupId)),
      tx.get(db.collection("group-managers").where("groupId", "==", groupId)),
    ]);
    if (!group.exists) throw createGroupError("Group not found", 404);
    const stillAffiliated = memberships.docs.some((d) => ["approved", "pending"].includes(d.data().status));
    const stillManaging = assignments.docs.some((d) => d.data().active === true);
    if (stillAffiliated || stillManaging) {
      throw createGroupError("Remove all active memberships, applications and managers before deleting the group.", 409);
    }
    tx.delete(ref);
    return { members: memberships.docs.map((d) => d.ref), managers: assignments.docs.map((d) => d.ref) };
  });
  const stale = [...members, ...managers];
  for (let i = 0; i < stale.length; i += 400) {
    const batch = db.batch();
    for (const record of stale.slice(i, i + 400)) batch.delete(record);
    await batch.commit();
  }
  return true;
}
