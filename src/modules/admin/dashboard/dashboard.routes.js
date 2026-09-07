import { Router } from "express";

import { authenticate } from "../../../middleware/auth.middleware.js";
import {
  requireActiveAccount,
  requireRole,
} from "../../../middleware/authorization.middleware.js";

import { getDashboardStatsController } from "./dashboard.controller.js";

const router = Router();

router.get(
  "/",
  authenticate,
  requireActiveAccount,
  requireRole("admin"),
  getDashboardStatsController,
);

export default router;
