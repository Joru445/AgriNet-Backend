import { Router } from "express";

import { authenticate } from "../../middleware/auth.middleware.js";
import { requireActiveAccount } from "../../middleware/authorization.middleware.js";
import { rateLimit } from "../../middleware/rate-limit.middleware.js";
import { env } from "../../config/env.js";

import {
  getInquiriesController,
  getInquiryGroupCountsController,
  getInquiryByIdController,
  acceptInquiryController,
  startTransactionController,
  requestCompletionController,
  submitProofController,
  confirmProofController,
  rejectProofController,
  cancelInquiryController,
  acceptPreorderAgreementController,
  advancePreorderController,
  streamInquiriesController,
} from "./inquiry.controller.js";

const router = Router();

const auth = [authenticate, requireActiveAccount];
const writeLimit = rateLimit({ max: env.rateLimit.writeMax });

/*
 * ============================================================
 * READ
 * ============================================================
 */

router.get("/", ...auth, getInquiriesController);
router.get("/group-counts", ...auth, getInquiryGroupCountsController);
router.get("/stream", ...auth, streamInquiriesController);
router.get("/:id", ...auth, getInquiryByIdController);

/*
 * ============================================================
 * WRITE
 * ============================================================
 */

router.post("/accept", ...auth, writeLimit, acceptInquiryController);
router.patch("/:id/accept-agreement", ...auth, writeLimit, acceptPreorderAgreementController);
router.patch("/:id/preparation/:state", ...auth, writeLimit, advancePreorderController);
router.patch("/:id/start", ...auth, writeLimit, startTransactionController);
router.patch("/:id/request-completion", ...auth, writeLimit, requestCompletionController);
router.post("/:id/proof", ...auth, writeLimit, submitProofController);
router.patch("/:id/confirm-completion", ...auth, writeLimit, confirmProofController);
router.patch("/:id/reject-proof", ...auth, writeLimit, rejectProofController);
router.patch("/:id/cancel", ...auth, writeLimit, cancelInquiryController);

export default router;
