import { Router } from "express";

import { authenticate } from "../../../middleware/auth.middleware.js";
import {
  requireActiveAccount,
  requireRole,
} from "../../../middleware/authorization.middleware.js";

import { changeReportStatus } from "./report.controller.js";

const router = Router();

router.patch(
  "/:reportId/status",
  authenticate,
  requireActiveAccount,
  requireRole("admin"),
  changeReportStatus,
);

export default router;