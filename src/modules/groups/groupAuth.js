// ============================================================
// Group Authorization
// ============================================================
//
// Reusable authorization functions for group-scoped operations.
// Builds on top of the existing authentication system:
//   - authenticate middleware sets req.user = { uid, role, status, ... }
//   - requireActiveAccount ensures the user is active
//
// This module provides:
//   - Platform-level admin checks
//   - Group-level manager checks
//   - Permission-based authorization
//   - Express middleware factories for route protection
//
// IMPORTANT: The authenticated actor always comes from req.user.uid
// (the verified Firebase token). Never trust UID values from the
// request body or params when they represent the acting user.
// ============================================================

import {
  checkManagerPermission,
  getGroupManager,
} from "./groupManagerService.js";

// ============================================================
// PLATFORM-LEVEL CHECKS
// ============================================================

/**
 * Check whether a user is a platform admin.
 *
 * @param {Object} user - the authenticated user object (req.user)
 * @returns {boolean}
 */
export function isPlatformAdmin(user) {
  return user?.role === "admin";
}

// ============================================================
// GROUP-LEVEL CHECKS
// ============================================================

/**
 * Check whether a user is an active manager of a specific group.
 *
 * @param {string} userId
 * @param {string} groupId
 * @returns {Promise<boolean>}
 */
export async function isGroupManager(userId, groupId) {
  // Check if they're an active manager with any permission
  const record = await getGroupManager(groupId, userId);
  return Boolean(record && record.active);
}

/**
 * Check whether a user has a specific permission for a group.
 * Platform admins always return true (bypass group permissions).
 *
 * @param {string} userId
 * @param {string} groupId
 * @param {string} permission - one of GROUP_PERMISSIONS values
 * @param {Object} [user] - optional user object for admin bypass
 * @returns {Promise<boolean>}
 */
export async function hasGroupPermission(userId, groupId, permission, user) {
  if (user && isPlatformAdmin(user)) return true;
  return checkManagerPermission(groupId, userId, permission);
}

/**
 * Check whether a user can manage a specific group.
 * true if: platform admin OR manager with group.edit permission.
 *
 * @param {Object} user - the authenticated user object (req.user)
 * @param {string} groupId
 * @returns {Promise<boolean>}
 */
export async function canManageGroup(user, groupId) {
  if (isPlatformAdmin(user)) return true;
  return checkManagerPermission(groupId, user.uid, "group.edit");
}

// ============================================================
// EXPRESS MIDDLEWARE FACTORIES
// ============================================================

/**
 * Middleware factory: require the authenticated user to have a specific
 * group-scoped permission.
 *
 * Platform admins bypass all group permission checks.
 *
 * Must be used after `authenticate` and `requireActiveAccount`.
 *
 * Reads groupId from req.params.groupId.
 * Uses req.user.uid as the acting user (from verified Firebase token).
 *
 * @param {string} permission - one of GROUP_PERMISSIONS values
 * @returns {Function} Express middleware
 *
 * @example
 * router.post("/:groupId/memberships/:userId/approve",
 *   authenticate,
 *   requireActiveAccount,
 *   requireGroupPermission("applications.approve"),
 *   approveApplicationController,
 * );
 */
export function requireGroupPermission(permission) {
  return async (req, res, next) => {
    try {
      const { groupId } = req.params;

      if (!groupId) {
        return res.status(400).json({
          success: false,
          message: "groupId is required.",
        });
      }

      // Platform admins bypass group permission checks
      if (isPlatformAdmin(req.user)) {
        return next();
      }

      const granted = await checkManagerPermission(
        groupId,
        req.user.uid,
        permission,
      );

      if (!granted) {
        return res.status(403).json({
          success: false,
          message: "You do not have permission to perform this action.",
        });
      }

      next();
    } catch (error) {
      console.error("Group permission check failed:", error);
      return res.status(500).json({
        success: false,
        message: "Failed to verify group permissions.",
      });
    }
  };
}

/**
 * Middleware factory: require the authenticated user to be a manager
 * of the specified group (any active permission).
 *
 * Platform admins bypass this check.
 *
 * Must be used after `authenticate` and `requireActiveAccount`.
 *
 * @returns {Function} Express middleware
 */
export function requireGroupManager() {
  return async (req, res, next) => {
    try {
      const { groupId } = req.params;

      if (!groupId) {
        return res.status(400).json({
          success: false,
          message: "groupId is required.",
        });
      }

      if (isPlatformAdmin(req.user)) {
        return next();
      }

      const managed = await isGroupManager(req.user.uid, groupId);

      if (!managed) {
        return res.status(403).json({
          success: false,
          message: "You are not a manager of this group.",
        });
      }

      next();
    } catch (error) {
      console.error("Group manager check failed:", error);
      return res.status(500).json({
        success: false,
        message: "Failed to verify group membership.",
      });
    }
  };
}
