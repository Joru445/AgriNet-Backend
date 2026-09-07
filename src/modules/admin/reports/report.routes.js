import { Router } from "express";

import { authenticate } from "../../../middleware/auth.middleware.js";
import {
  requireActiveAccount,
  requireRole,
} from "../../../middleware/authorization.middleware.js";

import {
  changeReportStatus,
  createReportController,
  getUserReportsController,
  listReportsController,
} from "./report.controller.js";

const router = Router();

/*
 * ============================================================
 * USER — CREATE REPORT
 * ============================================================
 */

router.post(
  "/",
  authenticate,
  requireActiveAccount,
  createReportController,
);

/*
 * ============================================================
 * USER — GET MY REPORTS
 * ============================================================
 */

router.get(
  "/mine",
  authenticate,
  requireActiveAccount,
  getUserReportsController,
);

/*
 * ============================================================
 * ADMIN — LIST ALL REPORTS
 * ============================================================
 */

router.get(
  "/",
  authenticate,
  requireActiveAccount,
  requireRole("admin"),
  listReportsController,
);

/*
 * ============================================================
 * ADMIN — UPDATE REPORT STATUS
 * ============================================================
 */

router.patch(
  "/:reportId/status",
  authenticate,
  requireActiveAccount,
  requireRole("admin"),
  changeReportStatus,
);

export default router;
