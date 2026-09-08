import { Router } from "express";

import { authenticate } from "../../../middleware/auth.middleware.js";
import {
  requireActiveAccount,
  requireRole,
} from "../../../middleware/authorization.middleware.js";

import {
  getUserGrowthController,
  getProductAnalyticsController,
  getTransactionAnalyticsController,
  getCategoryDistributionController,
} from "./metrics.controller.js";

const router = Router();

const adminGuard = [
  authenticate,
  requireActiveAccount,
  requireRole("admin"),
];

router.get("/user-growth", adminGuard, getUserGrowthController);

router.get("/product-analytics", adminGuard, getProductAnalyticsController);

router.get("/transaction-analytics", adminGuard, getTransactionAnalyticsController);

router.get("/category-distribution", adminGuard, getCategoryDistributionController);

export default router;
