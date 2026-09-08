import { Router } from "express";

import { authenticate } from "../../../middleware/auth.middleware.js";
import {
  requireActiveAccount,
  requireRole,
} from "../../../middleware/authorization.middleware.js";

import {
  getFarmerInquiryAnalyticsController,
  getFarmerProductAnalyticsController,
} from "./metrics.controller.js";

const router = Router();

const farmerGuard = [
  authenticate,
  requireActiveAccount,
  requireRole("farmer"),
];

/*
 * The farmer identity is taken exclusively from the authenticated
 * Firebase ID token (req.user.uid). No user-controlled UID is ever
 * accepted from the query string or request body.
 */

router.get("/inquiry-analytics", farmerGuard, getFarmerInquiryAnalyticsController);

router.get("/product-analytics", farmerGuard, getFarmerProductAnalyticsController);

export default router;
