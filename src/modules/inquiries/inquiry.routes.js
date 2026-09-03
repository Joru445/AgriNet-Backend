import { Router } from "express";

import { authenticate } from "../../middleware/auth.middleware.js";
import { requireActiveAccount } from "../../middleware/authorization.middleware.js";

import {
  getInquiriesController,
  getInquiryByIdController,
  acceptInquiryController,
  startTransactionController,
  requestCompletionController,
  submitProofController,
  confirmProofController,
  rejectProofController,
  cancelInquiryController,
} from "./inquiry.controller.js";

const router = Router();

const auth = [authenticate, requireActiveAccount];

/*
 * ============================================================
 * READ
 * ============================================================
 */

router.get("/", ...auth, getInquiriesController);
router.get("/:id", ...auth, getInquiryByIdController);

/*
 * ============================================================
 * WRITE
 * ============================================================
 */

router.post("/accept", ...auth, acceptInquiryController);
router.patch("/:id/start", ...auth, startTransactionController);
router.patch("/:id/request-completion", ...auth, requestCompletionController);
router.post("/:id/proof", ...auth, submitProofController);
router.patch("/:id/confirm-completion", ...auth, confirmProofController);
router.patch("/:id/reject-proof", ...auth, rejectProofController);
router.patch("/:id/cancel", ...auth, cancelInquiryController);

export default router;
