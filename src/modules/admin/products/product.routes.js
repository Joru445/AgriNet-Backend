import { Router } from "express";

import { authenticate } from "../../../middleware/auth.middleware.js";
import {
  requireActiveAccount,
  requireRole,
} from "../../../middleware/authorization.middleware.js";

import {
  listProducts,
  getProduct,
  changeProductAvailability,
} from "./product.controller.js";

const router = Router();

const adminGuard = [authenticate, requireActiveAccount, requireRole("admin")];

router.get("/", ...adminGuard, listProducts);

router.get("/:id", ...adminGuard, getProduct);

router.patch(
  "/:productId/availability",
  ...adminGuard,
  changeProductAvailability,
);

export default router;
