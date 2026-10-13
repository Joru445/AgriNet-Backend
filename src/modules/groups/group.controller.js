import {
  createGroup,
  getGroup,
  listGroups,
  updateGroup,
  deleteGroup,
} from "./groupService.js";
import {
  applyToGroup,
  approveApplication,
  rejectApplication,
  removeGroupMember,
  getMembership,
  addGroupMember,
  getGroupMembers,
  getGroupApplications,
  getUserMemberships,
  getGroupMemberCount,
  getApprovedMembershipsForUser,
} from "./groupMembershipService.js";
import {
  assignGroupManager,
  removeGroupManager,
  updateManagerPermissions,
  getGroupManager,
  getGroupManagers,
  getUserManagedGroups,
} from "./groupManagerService.js";
import {
  notifyApplicationReceived,
  notifyApplicationApproved,
  notifyApplicationRejected,
  notifyMembershipRemoved,
  notifyManagerAssigned,
  notifyManagerPermissionsUpdated,
  notifyManagerRemoved,
  auditGroupCreated,
  auditGroupUpdated,
  auditGroupDeleted,
  auditApplicationSubmitted,
  auditApplicationApproved,
  auditApplicationRejected,
  auditMemberRemoved,
  auditManagerAssigned,
  auditManagerPermissionsUpdated,
  auditManagerRemoved,
} from "./groupSideEffects.js";

// ============================================================
// GROUP CONTROLLERS
// ============================================================

export async function createGroupController(req, res, next) {
  try {
    const { name, description, imageUrl } = req.body;

    if (!name || typeof name !== "string" || !name.trim()) {
      return res.status(400).json({
        success: false,
        message: "name is required.",
      });
    }

    const group = await createGroup({
      name,
      description,
      imageUrl,
      createdBy: req.user.uid,
    });

    auditGroupCreated({ actorId: req.user.uid, groupId: group.id });

    res.status(201).json({ success: true, data: group });
  } catch (error) {
    next(error);
  }
}

export async function getGroupController(req, res, next) {
  try {
    const { groupId } = req.params;
    const group = await getGroup(groupId);

    if (!group) {
      return res.status(404).json({
        success: false,
        message: "Group not found.",
      });
    }

    res.status(200).json({ success: true, data: group });
  } catch (error) {
    next(error);
  }
}

export async function listGroupsController(req, res, next) {
  try {
    const { active } = req.query;
    const filter = {};
    if (active !== undefined) {
      filter.active = active === "true";
    }

    const groups = await listGroups(filter);

    res.status(200).json({ success: true, data: groups });
  } catch (error) {
    next(error);
  }
}

export async function updateGroupController(req, res, next) {
  try {
    const { groupId } = req.params;
    const { name, description, imageUrl, active } = req.body;

    const group = await updateGroup(groupId, { name, description, imageUrl, active });

    const changedFields = Object.keys({ name, description, imageUrl, active }).filter(
      (k) => req.body[k] !== undefined,
    );
    auditGroupUpdated({ actorId: req.user.uid, groupId, changedFields });

    res.status(200).json({ success: true, data: group });
  } catch (error) {
    next(error);
  }
}

export async function deleteGroupController(req, res, next) {
  try {
    const { groupId } = req.params;
    await deleteGroup(groupId);

    auditGroupDeleted({ actorId: req.user.uid, groupId });

    res.status(200).json({ success: true, message: "Group deleted." });
  } catch (error) {
    next(error);
  }
}

// ============================================================
// MEMBERSHIP CONTROLLERS
// ============================================================

export async function applyToGroupController(req, res, next) {
  try {
    const { groupId } = req.params;

    const membership = await applyToGroup(groupId, req.user.uid);

    auditApplicationSubmitted({ actorId: req.user.uid, groupId });
    notifyApplicationReceived({ groupId, applicantId: req.user.uid });

    res.status(201).json({ success: true, data: membership });
  } catch (error) {
    next(error);
  }
}

export async function approveApplicationController(req, res, next) {
  try {
    const { groupId, userId } = req.params;

    const membership = await approveApplication(groupId, userId, req.user.uid);

    auditApplicationApproved({ actorId: req.user.uid, groupId, applicantId: userId });
    notifyApplicationApproved({ groupId, applicantId: userId });

    res.status(200).json({ success: true, data: membership });
  } catch (error) {
    next(error);
  }
}

export async function rejectApplicationController(req, res, next) {
  try {
    const { groupId, userId } = req.params;

    const membership = await rejectApplication(groupId, userId, req.user.uid);

    auditApplicationRejected({ actorId: req.user.uid, groupId, applicantId: userId });
    notifyApplicationRejected({ groupId, applicantId: userId });

    res.status(200).json({ success: true, data: membership });
  } catch (error) {
    next(error);
  }
}

export async function addGroupMemberController(req, res, next) {
  try {
    const { groupId } = req.params;
    const userId = typeof req.body.userId === "string" ? req.body.userId.trim() : "";
    if (!userId) return res.status(400).json({ success: false, message: "userId is required" });
    const member = await addGroupMember(groupId, userId, req.user.uid);
    auditApplicationApproved({ actorId: req.user.uid, groupId, applicantId: userId });
    notifyApplicationApproved({ groupId, applicantId: userId });
    return res.status(201).json({ success: true, data: member });
  } catch (error) { next(error); }
}

export async function removeGroupMemberController(req, res, next) {
  try {
    const { groupId, userId } = req.params;

    const membership = await removeGroupMember(groupId, userId, req.user.uid);

    auditMemberRemoved({ actorId: req.user.uid, groupId, userId });
    notifyMembershipRemoved({ groupId, userId });

    res.status(200).json({ success: true, data: membership });
  } catch (error) {
    next(error);
  }
}

export async function getMembershipController(req, res, next) {
  try {
    const { groupId, userId } = req.params;

    const membership = await getMembership(groupId, userId);

    if (!membership) {
      return res.status(404).json({
        success: false,
        message: "Membership not found.",
      });
    }

    res.status(200).json({ success: true, data: membership });
  } catch (error) {
    next(error);
  }
}

export async function getGroupMembersController(req, res, next) {
  try {
    const { groupId } = req.params;

    const members = await getGroupMembers(groupId);

    res.status(200).json({ success: true, data: members });
  } catch (error) {
    next(error);
  }
}

export async function getGroupApplicationsController(req, res, next) {
  try {
    const { groupId } = req.params;

    const applications = await getGroupApplications(groupId);

    res.status(200).json({ success: true, data: applications });
  } catch (error) {
    next(error);
  }
}

export async function getUserMembershipsController(req, res, next) {
  try {
    const { userId } = req.params;

    const memberships = await getUserMemberships(userId);

    res.status(200).json({ success: true, data: memberships });
  } catch (error) {
    next(error);
  }
}

/**
 * Get a user's approved group memberships enriched with group info.
 * Used for public profile display.
 */
export async function getUserApprovedGroupsController(req, res, next) {
  try {
    const { userId } = req.params;

    const groups = await getApprovedMembershipsForUser(userId);

    res.status(200).json({ success: true, data: groups });
  } catch (error) {
    next(error);
  }
}

export async function getGroupMemberCountController(req, res, next) {
  try {
    const { groupId } = req.params;
    const count = await getGroupMemberCount(groupId);

    res.status(200).json({ success: true, data: { count } });
  } catch (error) {
    next(error);
  }
}

// ============================================================
// MANAGER CONTROLLERS
// ============================================================

export async function assignGroupManagerController(req, res, next) {
  try {
    const { groupId } = req.params;
    const { userId, permissions } = req.body;

    if (!userId) {
      return res.status(400).json({
        success: false,
        message: "userId is required.",
      });
    }

    const manager = await assignGroupManager(groupId, userId, req.user.uid, permissions);

    auditManagerAssigned({ actorId: req.user.uid, groupId, userId });
    notifyManagerAssigned({ groupId, userId, assignedBy: req.user.uid });

    res.status(201).json({ success: true, data: manager });
  } catch (error) {
    next(error);
  }
}

export async function removeGroupManagerController(req, res, next) {
  try {
    const { groupId, userId } = req.params;

    const manager = await removeGroupManager(groupId, userId);

    auditManagerRemoved({ actorId: req.user.uid, groupId, userId });
    notifyManagerRemoved({ groupId, userId, removedBy: req.user.uid });

    res.status(200).json({ success: true, data: manager });
  } catch (error) {
    next(error);
  }
}

export async function updateManagerPermissionsController(req, res, next) {
  try {
    const { groupId, userId } = req.params;
    const { permissions } = req.body;

    if (!permissions || !Array.isArray(permissions)) {
      return res.status(400).json({
        success: false,
        message: "permissions must be an array.",
      });
    }

    const existingManager = await getGroupManager(groupId, userId);
    const previousPermissions = existingManager?.permissions ?? [];

    const manager = await updateManagerPermissions(groupId, userId, permissions);

    auditManagerPermissionsUpdated({
      actorId: req.user.uid,
      groupId,
      userId,
      previousPermissions,
      newPermissions: permissions,
    });
    notifyManagerPermissionsUpdated({ groupId, userId, updatedBy: req.user.uid });

    res.status(200).json({ success: true, data: manager });
  } catch (error) {
    next(error);
  }
}

export async function getGroupManagerController(req, res, next) {
  try {
    const { groupId, userId } = req.params;

    const manager = await getGroupManager(groupId, userId);

    if (!manager) {
      return res.status(404).json({
        success: false,
        message: "Manager not found.",
      });
    }

    res.status(200).json({ success: true, data: manager });
  } catch (error) {
    next(error);
  }
}

export async function getGroupManagersController(req, res, next) {
  try {
    const { groupId } = req.params;

    const managers = await getGroupManagers(groupId);

    res.status(200).json({ success: true, data: managers });
  } catch (error) {
    next(error);
  }
}

export async function getUserManagedGroupsController(req, res, next) {
  try {
    const { userId } = req.params;

    const managers = await getUserManagedGroups(userId);

    res.status(200).json({ success: true, data: managers });
  } catch (error) {
    next(error);
  }
}

// ============================================================
// AUTHENTICATED USER CONTROLLERS (/me)
// ============================================================

/**
 * Get the authenticated user's own memberships.
 * Derives userId from req.user.uid (verified Firebase token).
 */
export async function getMyMembershipsController(req, res, next) {
  try {
    const memberships = await getUserMemberships(req.user.uid);

    res.status(200).json({ success: true, data: memberships });
  } catch (error) {
    next(error);
  }
}

/**
 * Get the authenticated user's own managed groups.
 * Derives userId from req.user.uid (verified Firebase token).
 */
export async function getMyManagedGroupsController(req, res, next) {
  try {
    const managers = await getUserManagedGroups(req.user.uid);

    res.status(200).json({ success: true, data: managers });
  } catch (error) {
    next(error);
  }
}
