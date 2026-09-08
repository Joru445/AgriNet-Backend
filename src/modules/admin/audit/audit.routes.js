import { Router } from "express";

import { authenticate } from "../../../middleware/auth.middleware.js";
import {
  requireActiveAccount,
  requireRole,
} from "../../../middleware/authorization.middleware.js";

import { listAuditLogsController } from "./audit.controller.js";

const router = Router();

const adminGuard = [authenticate, requireActiveAccount, requireRole("admin")];

router.get("/", ...adminGuard, listAuditLogsController);

export default router;
