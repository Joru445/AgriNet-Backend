import { Router } from "express";

import { authenticate } from "../../../middleware/auth.middleware.js";
import {
  requireActiveAccount,
  requireRole,
} from "../../../middleware/authorization.middleware.js";

import { changeFarmerVerification } from "./farmer.controller.js";

const router = Router();

router.patch(
  "/:uid/verification",
  authenticate,
  requireActiveAccount,
  requireRole("admin"),
  changeFarmerVerification,
);

export default router;