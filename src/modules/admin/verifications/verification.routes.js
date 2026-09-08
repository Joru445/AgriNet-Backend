import { Router } from "express";

import { authenticate } from "../../../middleware/auth.middleware.js";
import {
  requireActiveAccount,
  requireRole,
} from "../../../middleware/authorization.middleware.js";

import {
  listVerificationsController,
  getVerificationController,
  approveVerificationController,
  rejectVerificationController,
} from "./verification.controller.js";

const router = Router();

const adminGuard = [authenticate, requireActiveAccount, requireRole("admin")];

/**
 * Admin farmer verification routes.
 *
 * All routes require admin authentication.
 */

router.get("/", ...adminGuard, listVerificationsController);

router.get("/:id", ...adminGuard, getVerificationController);

router.post("/:id/approve", ...adminGuard, approveVerificationController);

router.post("/:id/reject", ...adminGuard, rejectVerificationController);

export default router;
