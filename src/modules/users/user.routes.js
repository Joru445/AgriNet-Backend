import { Router } from "express";

import { authenticate, optionalAuthenticate } from "../../middleware/auth.middleware.js";
import {
  requireActiveAccount,
  requireRole,
  requireSelf,
  requireSelfOrAdmin,
} from "../../middleware/authorization.middleware.js";
import { rateLimit } from "../../middleware/rate-limit.middleware.js";
import { env } from "../../config/env.js";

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
  updateVerifiedPhoneController,
  deleteUserProfileController,
  searchUsersController,
  getMyPrivateProfileController,
  getPublicProfileController,
  getPublicProfileByUsernameController,
  checkUsernameAvailabilityController,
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
  "/me/verified-phone",
  authenticate,
  requireActiveAccount,
  updateVerifiedPhoneController,
);

// Public profile resolution must precede the generic /:uid route.
router.get("/username-availability/:username", optionalAuthenticate, checkUsernameAvailabilityController);
router.get("/by-username/:username", optionalAuthenticate, getPublicProfileByUsernameController);
router.get("/public/:uid", optionalAuthenticate, getPublicProfileController);

router.get(
  "/me/profile",
  authenticate,
  requireActiveAccount,
  getMyPrivateProfileController,
);

router.patch(
  "/me/profile",
  authenticate,
  requireActiveAccount,
  rateLimit({ max: env.rateLimit.writeMax }),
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
  createUserController,
);

router.get(
  "/:uid",
  optionalAuthenticate,
  getUserProfileController,
);

router.patch(
  "/:uid",
  authenticate,
  requireActiveAccount,
  requireSelf,
  rateLimit({ max: env.rateLimit.writeMax }),
  updateUserController,
);

router.delete(
  "/:uid",
  authenticate,
  requireActiveAccount,
  requireSelfOrAdmin,
  rateLimit({ max: env.rateLimit.destructiveMax }),
  deleteUserProfileController,
);

export default router;
