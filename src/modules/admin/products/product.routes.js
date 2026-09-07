import { Router } from "express";

import { authenticate } from "../../../middleware/auth.middleware.js";
import {
  requireActiveAccount,
  requireRole,
} from "../../../middleware/authorization.middleware.js";

import { changeProductAvailability } from "./product.controller.js";

const router = Router();

router.patch(
  "/:productId/availability",
  authenticate,
  requireActiveAccount,
  requireRole("admin"),
  changeProductAvailability,
);

export default router;