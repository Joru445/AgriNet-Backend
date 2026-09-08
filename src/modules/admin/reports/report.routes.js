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
  getReportByIdController,
} from "./report.controller.js";

const router = Router();

const adminGuard = [authenticate, requireActiveAccount, requireRole("admin")];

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
  ...adminGuard,
  listReportsController,
);

/*
 * ============================================================
 * ADMIN — GET REPORT BY ID
 * ============================================================
 */

router.get(
  "/:reportId",
  ...adminGuard,
  getReportByIdController,
);

/*
 * ============================================================
 * ADMIN — UPDATE REPORT STATUS
 * ============================================================
 */

router.patch(
  "/:reportId/status",
  ...adminGuard,
  changeReportStatus,
);

export default router;
