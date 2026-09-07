import { Router } from "express";

import { authenticate } from "../../middleware/auth.middleware.js";
import { requireActiveAccount } from "../../middleware/authorization.middleware.js";

import { submitTransactionReviewController } from "./review.controller.js";

const router = Router();

/*
 * ============================================================
 * WRITE
 * ============================================================
 *
 * Submit farmer + product reviews for a completed transaction.
 * The consumer identity comes from the verified ID token.
 */

router.post(
  "/",
  authenticate,
  requireActiveAccount,
  submitTransactionReviewController,
);

export default router;