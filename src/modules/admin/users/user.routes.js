import { Router } from "express";

import { authenticate } from "../../../middleware/auth.middleware.js";
import {
  requireActiveAccount,
  requireRole,
} from "../../../middleware/authorization.middleware.js";

import { changeUserStatus } from "./user.controller.js";

const router = Router();

router.patch(
  "/:uid/status",
  authenticate,
  requireActiveAccount,
  requireRole("admin"),
  changeUserStatus,
);

export default router;