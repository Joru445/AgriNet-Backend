import { Router } from "express";

import { authenticate } from "../../../middleware/auth.middleware.js";
import {
  requireActiveAccount,
  requireRole,
} from "../../../middleware/authorization.middleware.js";
import { rateLimit } from "../../../middleware/rate-limit.middleware.js";
import { env } from "../../../config/env.js";

import {
  getMyVerificationController,
  submitVerificationController,
} from "./verification.controller.js";

const router = Router();

/**
 * Farmer verification routes.
 *
 * All routes require authentication and farmer role.
 * The server determines the farmer from the Firebase ID token.
 */

router.get(
  "/",
  authenticate,
  requireActiveAccount,
  requireRole("farmer"),
  getMyVerificationController,
);

router.post(
  "/",
  authenticate,
  requireActiveAccount,
  requireRole("farmer"),
  rateLimit({ max: env.rateLimit.writeMax }),
  submitVerificationController,
);

export default router;
