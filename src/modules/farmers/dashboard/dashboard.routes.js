import { Router } from "express";

import { authenticate } from "../../../middleware/auth.middleware.js";
import {
  requireActiveAccount,
  requireRole,
} from "../../../middleware/authorization.middleware.js";

import { getFarmerDashboardController } from "./dashboard.controller.js";

const router = Router();

/*
 * ============================================================
 * FARMER DASHBOARD
 * ============================================================
 *
 * The farmer identity is taken exclusively from the authenticated
 * Firebase ID token (req.user.uid). No user-controlled UID is ever
 * accepted from the query string or request body.
 */

router.get(
  "/",
  authenticate,
  requireActiveAccount,
  requireRole("farmer"),
  getFarmerDashboardController,
);

export default router;