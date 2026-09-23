// ============================================================
// GROUP SIDE-EFFECTS
// ============================================================
//
// Centralized notification and audit-log creation for group
// operations. All functions are fire-and-forget: they log
// failures but never throw, so the primary business action
// is never corrupted.
//
// Notification types use the "group" base type with specific
// event subtypes stored in metadata for deep-linking.
// ============================================================

import { db } from "../../config/firebase.js";
import {
  createNotificationFireAndForget,
  getGroupNotificationId,
} from "../notifications/notification.service.js";
import { createAuditLog } from "../admin/audit/audit.service.js";

// ============================================================
// NOTIFICATION TYPE CONSTANTS
// ============================================================

export const GROUP_NOTIFICATION_TYPES = {
  APPLICATION_RECEIVED: "group.application.received",
  APPLICATION_APPROVED: "group.application.approved",
  APPLICATION_REJECTED: "group.application.rejected",
  MEMBERSHIP_REMOVED: "group.membership.removed",
  MANAGER_ASSIGNED: "group.manager.assigned",
  MANAGER_PERMISSIONS_UPDATED: "group.manager.permissions_updated",
  MANAGER_REMOVED: "group.manager.removed",
};

// ============================================================
// AUDIT ACTION CONSTANTS
// ============================================================

export const GROUP_AUDIT_ACTIONS = {
  GROUP_CREATED: "group_created",
  GROUP_UPDATED: "group_updated",
  GROUP_DELETED: "group_deleted",
  APPLICATION_SUBMITTED: "group_application_submitted",
  APPLICATION_APPROVED: "group_application_approved",
  APPLICATION_REJECTED: "group_application_rejected",
  MEMBER_REMOVED: "group_member_removed",
  MANAGER_ASSIGNED: "group_manager_assigned",
  MANAGER_PERMISSIONS_UPDATED: "group_manager_permissions_updated",
  MANAGER_REMOVED: "group_manager_removed",
};

// ============================================================
// USER PROFILE HELPER
// ============================================================

/**
 * Fetch a user's display name and profile picture.
 * Returns fallback values if the fetch fails.
 */
async function getUserProfile(uid) {
  try {
    const snap = await db.collection("users").doc(uid).get();
    if (!snap.exists) return { fullname: "Unknown", profilePicture: null };
    const data = snap.data();
    return {
      fullname: data.fullname || "Unknown",
      profilePicture: data.profilePicture || null,
    };
  } catch {
    return { fullname: "Unknown", profilePicture: null };
  }
}

/**
 * Fetch a group's name.
 * Returns fallback if the fetch fails.
 */
async function getGroupName(groupId) {
  try {
    const snap = await db.collection("groups").doc(groupId).get();
    if (!snap.exists) return "Unknown Group";
    return snap.data().name || "Unknown Group";
  } catch {
    return "Unknown Group";
  }
}

/**
 * Get active managers of a group who have a specific permission.
 */
async function getManagersWithPermission(groupId, permission) {
  try {
    const snap = await db
      .collection("group-managers")
      .where("groupId", "==", groupId)
      .where("active", "==", true)
      .get();

    return snap.docs
      .map((doc) => doc.data())
      .filter((mgr) => mgr.permissions?.includes(permission))
      .map((mgr) => mgr.userId);
  } catch {
    return [];
  }
}

// ============================================================
// NOTIFICATION HELPERS
// ============================================================

/**
 * Notify managers when a farmer applies to a group.
 */
export function notifyApplicationReceived({ groupId, applicantId }) {
  const eventType = GROUP_NOTIFICATION_TYPES.APPLICATION_RECEIVED;

  getManagersWithPermission(groupId, "applications.view")
    .then(async (managerIds) => {
      if (managerIds.length === 0) return;

      const [applicant, groupName] = await Promise.all([
        getUserProfile(applicantId),
        getGroupName(groupId),
      ]);

      for (const managerId of managerIds) {
        createNotificationFireAndForget({
          notificationId: getGroupNotificationId(groupId, "application_received", managerId),
          recipientId: managerId,
          actorId: applicantId,
          type: "group",
          title: "New Membership Application",
          body: `${applicant.fullname} applied to join ${groupName}.`,
          entityType: "group",
          entityId: groupId,
          data: { groupId, userId: applicantId, event: "application_received" },
          senderAvatar: applicant.profilePicture,
          senderName: applicant.fullname,
        });
      }
    })
    .catch((err) => {
      console.warn("[GroupSideEffects] Failed to send application received notifications:", err.message);
    });
}

/**
 * Notify a farmer when their application is approved.
 */
export function notifyApplicationApproved({ groupId, applicantId, groupName }) {
  const eventType = GROUP_NOTIFICATION_TYPES.APPLICATION_APPROVED;

  Promise.all([
    groupName ? Promise.resolve(groupName) : getGroupName(groupId),
    getUserProfile(applicantId),
  ])
    .then(([name]) => {
      createNotificationFireAndForget({
        notificationId: getGroupNotificationId(groupId, "application_approved", applicantId),
        recipientId: applicantId,
        actorId: applicantId,
        type: "group",
        title: "Application Approved",
        body: `Your application to join ${name} has been approved.`,
        entityType: "group",
        entityId: groupId,
        data: { groupId, event: "application_approved" },
      });
    })
    .catch((err) => {
      console.warn("[GroupSideEffects] Failed to send application approved notification:", err.message);
    });
}

/**
 * Notify a farmer when their application is rejected.
 */
export function notifyApplicationRejected({ groupId, applicantId, groupName }) {
  const eventType = GROUP_NOTIFICATION_TYPES.APPLICATION_REJECTED;

  Promise.all([
    groupName ? Promise.resolve(groupName) : getGroupName(groupId),
    getUserProfile(applicantId),
  ])
    .then(([name]) => {
      createNotificationFireAndForget({
        notificationId: getGroupNotificationId(groupId, "application_rejected", applicantId),
        recipientId: applicantId,
        actorId: applicantId,
        type: "group",
        title: "Application Update",
        body: `Your application to join ${name} was not approved.`,
        entityType: "group",
        entityId: groupId,
        data: { groupId, event: "application_rejected" },
      });
    })
    .catch((err) => {
      console.warn("[GroupSideEffects] Failed to send application rejected notification:", err.message);
    });
}

/**
 * Notify a farmer when their membership is removed.
 */
export function notifyMembershipRemoved({ groupId, userId, groupName }) {
  const eventType = GROUP_NOTIFICATION_TYPES.MEMBERSHIP_REMOVED;

  Promise.all([
    groupName ? Promise.resolve(groupName) : getGroupName(groupId),
    getUserProfile(userId),
  ])
    .then(([name]) => {
      createNotificationFireAndForget({
        notificationId: getGroupNotificationId(groupId, "membership_removed", userId),
        recipientId: userId,
        actorId: userId,
        type: "group",
        title: "Group Membership Ended",
        body: `Your membership in ${name} has been ended.`,
        entityType: "group",
        entityId: groupId,
        data: { groupId, event: "membership_removed" },
      });
    })
    .catch((err) => {
      console.warn("[GroupSideEffects] Failed to send membership removed notification:", err.message);
    });
}

/**
 * Notify a user when they are assigned as a group manager.
 */
export function notifyManagerAssigned({ groupId, userId, assignedBy }) {
  const eventType = GROUP_NOTIFICATION_TYPES.MANAGER_ASSIGNED;

  Promise.all([
    getGroupName(groupId),
    getUserProfile(userId),
  ])
    .then(async ([groupName]) => {
      createNotificationFireAndForget({
        notificationId: getGroupNotificationId(groupId, "manager_assigned", userId),
        recipientId: userId,
        actorId: assignedBy,
        type: "group",
        title: "Group Manager Assignment",
        body: `You have been assigned to manage ${groupName}.`,
        entityType: "group",
        entityId: groupId,
        data: { groupId, event: "manager_assigned" },
      });
    })
    .catch((err) => {
      console.warn("[GroupSideEffects] Failed to send manager assigned notification:", err.message);
    });
}

/**
 * Notify a manager when their permissions are updated.
 */
export function notifyManagerPermissionsUpdated({ groupId, userId, updatedBy }) {
  const eventType = GROUP_NOTIFICATION_TYPES.MANAGER_PERMISSIONS_UPDATED;

  getGroupName(groupId)
    .then((groupName) => {
      createNotificationFireAndForget({
        notificationId: getGroupNotificationId(groupId, "manager_permissions_updated", userId),
        recipientId: userId,
        actorId: updatedBy,
        type: "group",
        title: "Management Permissions Updated",
        body: `Your management permissions for ${groupName} were updated.`,
        entityType: "group",
        entityId: groupId,
        data: { groupId, event: "manager_permissions_updated" },
      });
    })
    .catch((err) => {
      console.warn("[GroupSideEffects] Failed to send manager permissions notification:", err.message);
    });
}

/**
 * Notify a user when their manager assignment is removed.
 */
export function notifyManagerRemoved({ groupId, userId, removedBy, groupName }) {
  const eventType = GROUP_NOTIFICATION_TYPES.MANAGER_REMOVED;

  (groupName ? Promise.resolve(groupName) : getGroupName(groupId))
    .then((name) => {
      createNotificationFireAndForget({
        notificationId: getGroupNotificationId(groupId, "manager_removed", userId),
        recipientId: userId,
        actorId: removedBy || userId,
        type: "group",
        title: "Management Assignment Ended",
        body: `Your manager assignment for ${name} has been removed.`,
        entityType: "group",
        entityId: groupId,
        data: { groupId, event: "manager_removed" },
      });
    })
    .catch((err) => {
      console.warn("[GroupSideEffects] Failed to send manager removed notification:", err.message);
    });
}

// ============================================================
// AUDIT LOG HELPERS
// ============================================================

/**
 * Create an audit log for a group action.
 */
function auditGroup({ actorId, action, targetId, groupId, metadata = {} }) {
  createAuditLog({
    adminId: actorId,
    action,
    targetType: "group",
    targetId,
    metadata: { ...metadata, groupId },
  });
}

export function auditGroupCreated({ actorId, groupId }) {
  auditGroup({
    actorId,
    action: GROUP_AUDIT_ACTIONS.GROUP_CREATED,
    targetId: groupId,
    groupId,
  });
}

export function auditGroupUpdated({ actorId, groupId, changedFields }) {
  auditGroup({
    actorId,
    action: GROUP_AUDIT_ACTIONS.GROUP_UPDATED,
    targetId: groupId,
    groupId,
    metadata: { changedFields },
  });
}

export function auditGroupDeleted({ actorId, groupId }) {
  auditGroup({
    actorId,
    action: GROUP_AUDIT_ACTIONS.GROUP_DELETED,
    targetId: groupId,
    groupId,
  });
}

export function auditApplicationSubmitted({ actorId, groupId }) {
  auditGroup({
    actorId,
    action: GROUP_AUDIT_ACTIONS.APPLICATION_SUBMITTED,
    targetId: actorId,
    groupId,
  });
}

export function auditApplicationApproved({ actorId, groupId, applicantId }) {
  auditGroup({
    actorId,
    action: GROUP_AUDIT_ACTIONS.APPLICATION_APPROVED,
    targetId: applicantId,
    groupId,
  });
}

export function auditApplicationRejected({ actorId, groupId, applicantId }) {
  auditGroup({
    actorId,
    action: GROUP_AUDIT_ACTIONS.APPLICATION_REJECTED,
    targetId: applicantId,
    groupId,
  });
}

export function auditMemberRemoved({ actorId, groupId, userId }) {
  auditGroup({
    actorId,
    action: GROUP_AUDIT_ACTIONS.MEMBER_REMOVED,
    targetId: userId,
    groupId,
  });
}

export function auditManagerAssigned({ actorId, groupId, userId }) {
  auditGroup({
    actorId,
    action: GROUP_AUDIT_ACTIONS.MANAGER_ASSIGNED,
    targetId: userId,
    groupId,
  });
}

export function auditManagerPermissionsUpdated({ actorId, groupId, userId, previousPermissions, newPermissions }) {
  auditGroup({
    actorId,
    action: GROUP_AUDIT_ACTIONS.MANAGER_PERMISSIONS_UPDATED,
    targetId: userId,
    groupId,
    metadata: { previousPermissions, newPermissions },
  });
}

export function auditManagerRemoved({ actorId, groupId, userId }) {
  auditGroup({
    actorId,
    action: GROUP_AUDIT_ACTIONS.MANAGER_REMOVED,
    targetId: userId,
    groupId,
  });
}
