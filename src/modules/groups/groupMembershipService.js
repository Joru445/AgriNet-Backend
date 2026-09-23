import { db } from "../../config/firebase.js";
import { FieldValue } from "firebase-admin/firestore";
import {
  getGroupMembershipId,
  createGroupError,
} from "./groupHelpers.js";

const membershipsRef = db.collection("group-memberships");

// ============================================================
// VALID STATUS TRANSITIONS
//
// new → pending
// pending → approved
// pending → rejected
// approved → removed
//
// Reapplication after rejection/removal is deferred to a future
// product decision. For now, reapplication is not allowed.
// ============================================================

const VALID_TRANSITIONS = {
  pending: ["approved", "rejected"],
  approved: ["removed"],
};

// ============================================================
// MEMBERSHIP APPLICATION
// ============================================================

/**
 * A farmer applies to join a group.
 * Creates a membership document with status "pending".
 *
 * @param {string} groupId
 * @param {string} userId
 * @returns {Promise<Object>}
 */
export async function applyToGroup(groupId, userId) {
  if (!groupId || !userId) {
    throw createGroupError("groupId and userId are required", 400);
  }

  const groupRef = db.collection("groups").doc(groupId);
  const groupSnap = await groupRef.get();
  if (!groupSnap.exists) throw createGroupError("Group not found", 404);

  const groupData = groupSnap.data();
  if (!groupData.active) throw createGroupError("Group is not active", 400);

  const docId = getGroupMembershipId(groupId, userId);
  const ref = membershipsRef.doc(docId);
  const existing = await ref.get();

  if (existing.exists) {
    const data = existing.data();
    if (data.status === "pending") {
      throw createGroupError("Application is already pending", 409);
    }
    if (data.status === "approved") {
      throw createGroupError("Already a member of this group", 409);
    }
    // rejected or removed: reapplication is deferred to a future decision
    throw createGroupError(
      "Reapplication is not yet supported. Contact the group manager.",
      409,
    );
  }

  const membership = {
    groupId,
    userId,
    status: "pending",
    appliedAt: FieldValue.serverTimestamp(),
    reviewedAt: null,
    reviewedBy: null,
  };

  await ref.set(membership);
  return { id: docId, ...membership };
}

// ============================================================
// MEMBERSHIP REVIEW (approve / reject)
// ============================================================

/**
 * Approve a pending membership application.
 *
 * @param {string} groupId
 * @param {string} userId - the applicant
 * @param {string} reviewedBy - the manager/admin uid
 * @returns {Promise<Object>}
 */
export async function approveApplication(groupId, userId, reviewedBy) {
  return reviewApplication(groupId, userId, "approved", reviewedBy);
}

/**
 * Reject a pending membership application.
 *
 * @param {string} groupId
 * @param {string} userId - the applicant
 * @param {string} reviewedBy - the manager/admin uid
 * @returns {Promise<Object>}
 */
export async function rejectApplication(groupId, userId, reviewedBy) {
  return reviewApplication(groupId, userId, "rejected", reviewedBy);
}

/**
 * Internal: transition a membership to a new status.
 * Enforces valid status transitions.
 */
async function reviewApplication(groupId, userId, newStatus, reviewedBy) {
  if (!groupId || !userId) {
    throw createGroupError("groupId and userId are required", 400);
  }
  if (!reviewedBy) {
    throw createGroupError("reviewedBy is required", 400);
  }

  const docId = getGroupMembershipId(groupId, userId);
  const ref = membershipsRef.doc(docId);
  const snap = await ref.get();

  if (!snap.exists) throw createGroupError("Membership application not found", 404);

  const data = snap.data();
  if (data.status !== "pending") {
    throw createGroupError(
      `Cannot review application: current status is "${data.status}", expected "pending"`,
      400,
    );
  }

  await ref.update({
    status: newStatus,
    reviewedAt: FieldValue.serverTimestamp(),
    reviewedBy,
  });

  return { id: docId, ...data, status: newStatus, reviewedBy };
}

// ============================================================
// MEMBER REMOVAL
// ============================================================

/**
 * Remove a member from a group.
 * Only allowed for approved members.
 *
 * @param {string} groupId
 * @param {string} userId
 * @param {string} removedBy - the manager/admin uid
 * @returns {Promise<Object>}
 */
export async function removeGroupMember(groupId, userId, removedBy) {
  if (!groupId || !userId) {
    throw createGroupError("groupId and userId are required", 400);
  }
  if (!removedBy) {
    throw createGroupError("removedBy is required", 400);
  }

  const docId = getGroupMembershipId(groupId, userId);
  const ref = membershipsRef.doc(docId);
  const snap = await ref.get();

  if (!snap.exists) throw createGroupError("Membership not found", 404);

  const data = snap.data();
  const allowed = VALID_TRANSITIONS[data.status];
  if (!allowed || !allowed.includes("removed")) {
    throw createGroupError(
      `Cannot remove member: current status is "${data.status}"`,
      400,
    );
  }

  await ref.update({
    status: "removed",
    reviewedAt: FieldValue.serverTimestamp(),
    reviewedBy: removedBy,
  });

  return { id: docId, ...data, status: "removed" };
}

// ============================================================
// MEMBERSHIP QUERIES
// ============================================================

/**
 * Get a specific membership document.
 *
 * @param {string} groupId
 * @param {string} userId
 * @returns {Promise<Object|null>}
 */
export async function getMembership(groupId, userId) {
  if (!groupId || !userId) {
    throw createGroupError("groupId and userId are required", 400);
  }

  const docId = getGroupMembershipId(groupId, userId);
  const snap = await membershipsRef.doc(docId).get();

  if (!snap.exists) return null;
  return { id: snap.id, ...snap.data() };
}

/**
 * List approved members of a group.
 *
 * @param {string} groupId
 * @returns {Promise<Object[]>}
 */
export async function getGroupMembers(groupId) {
  if (!groupId) throw createGroupError("groupId is required", 400);

  const snap = await membershipsRef
    .where("groupId", "==", groupId)
    .where("status", "==", "approved")
    .orderBy("appliedAt", "desc")
    .get();

  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

/**
 * List pending applications for a group.
 *
 * @param {string} groupId
 * @returns {Promise<Object[]>}
 */
export async function getGroupApplications(groupId) {
  if (!groupId) throw createGroupError("groupId is required", 400);

  const snap = await membershipsRef
    .where("groupId", "==", groupId)
    .where("status", "==", "pending")
    .orderBy("appliedAt", "desc")
    .get();

  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

/**
 * List all memberships for a user across all groups.
 *
 * @param {string} userId
 * @returns {Promise<Object[]>}
 */
export async function getUserMemberships(userId) {
  if (!userId) throw createGroupError("userId is required", 400);

  const snap = await membershipsRef
    .where("userId", "==", userId)
    .orderBy("appliedAt", "desc")
    .get();

  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

/**
 * Get approved memberships for a user enriched with group info.
 * Returns only approved memberships with group name and imageUrl.
 *
 * @param {string} userId
 * @returns {Promise<Object[]>}
 */
export async function getApprovedMembershipsForUser(userId) {
  if (!userId) throw createGroupError("userId is required", 400);

  const snap = await membershipsRef
    .where("userId", "==", userId)
    .where("status", "==", "approved")
    .get();

  if (snap.empty) return [];

  const groupsRef = db.collection("groups");
  const groupIds = snap.docs.map((d) => d.data().groupId);
  const groupSnaps = await Promise.all(
    groupIds.map((id) => groupsRef.doc(id).get()),
  );

  const groupMap = {};
  groupSnaps.forEach((gs) => {
    if (gs.exists) {
      groupMap[gs.id] = { id: gs.id, name: gs.data().name, imageUrl: gs.data().imageUrl };
    }
  });

  return snap.docs
    .map((d) => {
      const data = d.data();
      const group = groupMap[data.groupId];
      if (!group) return null;
      return {
        groupId: data.groupId,
        groupName: group.name,
        groupImageUrl: group.imageUrl,
        status: data.status,
        appliedAt: data.appliedAt,
      };
    })
    .filter(Boolean);
}

/**
 * Get the count of approved members in a group.
 *
 * @param {string} groupId
 * @returns {Promise<number>}
 */
export async function getGroupMemberCount(groupId) {
  if (!groupId) throw createGroupError("groupId is required", 400);

  const snap = await membershipsRef
    .where("groupId", "==", groupId)
    .where("status", "==", "approved")
    .count()
    .get();

  return snap.data().count;
}
