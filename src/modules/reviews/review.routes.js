import { Router } from "express";

import { authenticate } from "../../middleware/auth.middleware.js";
import { requireActiveAccount } from "../../middleware/authorization.middleware.js";
import { rateLimit } from "../../middleware/rate-limit.middleware.js";
import { env } from "../../config/env.js";

import {
  submitTransactionReviewController,
  listFarmerReviewsController,
  getFarmerReviewSummaryController,
  getInquiryFarmerReviewController,
  listProductReviewsController,
  getProductReviewSummariesController,
  getInquiryProductReviewController,
  getProductReviewProofsController,
} from "./review.controller.js";

const router = Router();

/*
 * ============================================================
 * WRITE
 * ============================================================
 */

router.post(
  "/",
  authenticate,
  requireActiveAccount,
  rateLimit({ max: env.rateLimit.writeMax }),
  submitTransactionReviewController,
);

/*
 * ============================================================
 * READ — FARMER REVIEWS
 * ============================================================
 */

router.get("/farmers/:farmerId", listFarmerReviewsController);
router.get("/farmers/:farmerId/summary", getFarmerReviewSummaryController);

/*
 * ============================================================
 * READ — PRODUCT REVIEWS
 * ============================================================
 */

router.get("/products/summaries", getProductReviewSummariesController);
router.get("/products/:productId", listProductReviewsController);

/*
 * ============================================================
 * READ — INQUIRY REVIEWS
 * ============================================================
 */

router.get("/inquiries/:inquiryId/farmer", getInquiryFarmerReviewController);
router.get("/inquiries/:inquiryId/product", getInquiryProductReviewController);

router.get(
  "/products/:productId/proofs",
  authenticate,
  requireActiveAccount,
  rateLimit({ max: env.rateLimit.max }),
  getProductReviewProofsController,
);

export default router;
