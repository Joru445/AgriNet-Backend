import { Router } from "express";

import { authenticate } from "../../middleware/auth.middleware.js";
import { requireActiveAccount, requireRole } from "../../middleware/authorization.middleware.js";
import { rateLimit } from "../../middleware/rate-limit.middleware.js";
import { env } from "../../config/env.js";

import {
  requireGroupPermission,
  requireGroupManager,
} from "./groupAuth.js";
import {
  GROUP_PERMISSIONS,
} from "./groupPermissions.js";

import {
  createGroupController,
  getGroupController,
  listGroupsController,
  updateGroupController,
  deleteGroupController,
  applyToGroupController,
  approveApplicationController,
  rejectApplicationController,
  removeGroupMemberController,
  addGroupMemberController,
  getMembershipController,
  getGroupMembersController,
  getGroupApplicationsController,
  getUserMembershipsController,
  getGroupMemberCountController,
  assignGroupManagerController,
  removeGroupManagerController,
  updateManagerPermissionsController,
  getGroupManagerController,
  getGroupManagersController,
  getUserManagedGroupsController,
  getMyMembershipsController,
  getMyManagedGroupsController,
  getUserApprovedGroupsController,
} from "./group.controller.js";

const router = Router();

// Public affiliation data deliberately exposes only approved memberships and
// the associated public group metadata. It is used by public farmer profiles.
router.get("/user/:userId/approved-groups", getUserApprovedGroupsController);
// Discovery documents are public and contain no membership, manager, or
// contact data. All relationship routes remain session-protected below.
router.get("/", listGroupsController);
router.get("/:groupId/member-count", getGroupMemberCountController);
router.get("/:groupId", getGroupController);

router.use(authenticate, requireActiveAccount);

// ── Authenticated user endpoints (/me) ────────────────────────
// These MUST come before /:groupId to avoid being caught by parameterized routes.
router.get("/me/memberships", getMyMembershipsController);
router.get("/me/managed", getMyManagedGroupsController);

// ── Public group listing (authenticated users) ────────────────

// ── Group management ──────────────────────────────────────────
router.post(
  "/",
  requireRole("admin"),
  rateLimit({ max: env.rateLimit.writeMax }),
  createGroupController,
);
// Edit group: admin OR manager with group.edit permission
router.patch(
  "/:groupId",
  requireGroupPermission(GROUP_PERMISSIONS.GROUP_EDIT),
  rateLimit({ max: env.rateLimit.writeMax }),
  updateGroupController,
);
// Delete group: admin only
router.delete(
  "/:groupId",
  requireRole("admin"),
  rateLimit({ max: env.rateLimit.destructiveMax }),
  deleteGroupController,
);

// ── Manager management (admin only) ───────────────────────────
router.post(
  "/:groupId/managers",
  requireRole("admin"),
  rateLimit({ max: env.rateLimit.writeMax }),
  assignGroupManagerController,
);
router.delete(
  "/:groupId/managers/:userId",
  requireRole("admin"),
  rateLimit({ max: env.rateLimit.writeMax }),
  removeGroupManagerController,
);
router.patch(
  "/:groupId/managers/:userId/permissions",
  requireRole("admin"),
  rateLimit({ max: env.rateLimit.writeMax }),
  updateManagerPermissionsController,
);
router.get(
  "/:groupId/managers",
  requireGroupManager(),
  getGroupManagersController,
);
router.get(
  "/:groupId/managers/:userId",
  requireGroupManager(),
  getGroupManagerController,
);

// ── Membership (farmer applies, manager/admin reviews) ────────
router.post(
  "/:groupId/apply",
  requireRole("farmer"),
  rateLimit({ max: env.rateLimit.writeMax }),
  applyToGroupController,
);

// Approve/reject applications — requires applications.approve permission
router.post(
  "/:groupId/memberships/:userId/approve",
  requireGroupPermission(GROUP_PERMISSIONS.APPLICATIONS_APPROVE),
  rateLimit({ max: env.rateLimit.writeMax }),
  approveApplicationController,
);
router.post(
  "/:groupId/memberships/:userId/reject",
  requireGroupPermission(GROUP_PERMISSIONS.APPLICATIONS_REJECT),
  rateLimit({ max: env.rateLimit.writeMax }),
  rejectApplicationController,
);

// Direct-add: permitted manager can enroll an eligible farmer immediately.
router.post(
  "/:groupId/memberships",
  requireGroupPermission(GROUP_PERMISSIONS.MEMBERS_ADD),
  rateLimit({ max: env.rateLimit.writeMax }),
  addGroupMemberController,
);

// Remove member — requires members.remove permission
router.delete(
  "/:groupId/memberships/:userId",
  requireGroupPermission(GROUP_PERMISSIONS.MEMBERS_REMOVE),
  rateLimit({ max: env.rateLimit.writeMax }),
  removeGroupMemberController,
);

// View members — requires members.view permission
router.get(
  "/:groupId/memberships",
  requireGroupPermission(GROUP_PERMISSIONS.MEMBERS_VIEW),
  getGroupMembersController,
);

// View applications — requires applications.view permission
router.get(
  "/:groupId/applications",
  requireGroupPermission(GROUP_PERMISSIONS.APPLICATIONS_VIEW),
  getGroupApplicationsController,
);

// View single membership — requires members.view permission
router.get(
  "/:groupId/memberships/:userId",
  requireGroupPermission(GROUP_PERMISSIONS.MEMBERS_VIEW),
  getMembershipController,
);

// ── User's own memberships ────────────────────────────────────
router.get("/user/:userId/memberships", (req, res, next) => {
  if (req.user.uid !== req.params.userId && req.user.role !== "admin") {
    return res.status(403).json({ success: false, message: "Access to another user's applications is forbidden." });
  }
  next();
}, getUserMembershipsController);
router.get("/user/:userId/managed-groups", (req, res, next) => {
  if (req.user.uid !== req.params.userId && req.user.role !== "admin") {
    return res.status(403).json({ success: false, message: "Access to another user's manager profile is forbidden." });
  }
  next();
}, getUserManagedGroupsController);

export default router;
