import { Router } from "express";

import { authenticate } from "../../middleware/auth.middleware.js";
import {
  requireActiveAccount,
  requireRole,
  requireSelf,
} from "../../middleware/authorization.middleware.js";

import {
  createUserController,
  getUsersController,
  getUserProfileController,
  updateUserController,
  updateMyProfileController,
  syncTransactionStatsController,
  updateUserRoleController,
  updateUserStatusController,
  updateManagedUserController,
  updateNotificationPreferencesController,
  deleteUserProfileController,
  searchUsersController,
} from "./user.controller.js";

const router = Router();

/*
 * ============================================================
 * ADMIN
 * ============================================================
 */

router.get(
  "/",
  authenticate,
  requireActiveAccount,
  requireRole("admin"),
  getUsersController,
);

router.patch(
  "/:uid/role",
  authenticate,
  requireActiveAccount,
  requireRole("admin"),
  updateUserRoleController,
);

router.patch(
  "/:uid/status",
  authenticate,
  requireActiveAccount,
  requireRole("admin"),
  updateUserStatusController,
);

router.patch(
  "/:uid/managed",
  authenticate,
  requireActiveAccount,
  requireRole("admin"),
  updateManagedUserController,
);

/*
 * ============================================================
 * SEARCH
 * ============================================================
 */

router.get(
  "/search",
  authenticate,
  requireActiveAccount,
  searchUsersController,
);

/*
 * ============================================================
 * NOTIFICATION PREFERENCES (must be before /:uid routes)
 * ============================================================
 */

router.patch(
  "/me/notification-preferences",
  authenticate,
  requireActiveAccount,
  updateNotificationPreferencesController,
);

router.patch(
  "/me/profile",
  authenticate,
  requireActiveAccount,
  updateMyProfileController,
);

router.patch(
  "/me/transaction-stats",
  authenticate,
  requireActiveAccount,
  syncTransactionStatsController,
);

/*
 * ============================================================
 * USER
 * ============================================================
 */

router.post(
  "/",
  authenticate,
  requireActiveAccount,
  createUserController,
);

router.get(
  "/:uid",
  authenticate,
  requireActiveAccount,
  getUserProfileController,
);

router.patch(
  "/:uid",
  authenticate,
  requireActiveAccount,
  requireSelf,
  updateUserController,
);

router.delete(
  "/:uid",
  authenticate,
  requireActiveAccount,
  requireSelf,
  deleteUserProfileController,
);

export default router;
