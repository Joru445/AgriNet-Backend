import { Router } from "express";

import { authenticate } from "../../middleware/auth.middleware.js";
import { requireActiveAccount } from "../../middleware/authorization.middleware.js";
import { rateLimit } from "../../middleware/rate-limit.middleware.js";
import { env } from "../../config/env.js";

import {
  sendMessageController,
  getMessagesController,
  streamMessagesController,
  updateLiveLocationController,
  endLiveLocationController,
} from "./message.controller.js";

const router = Router();

const auth = [authenticate, requireActiveAccount];

/*
 * ============================================================
 * WRITE
 * ============================================================
 */

router.post("/", ...auth, rateLimit({ max: env.rateLimit.messageMax }), sendMessageController);

/*
 * ============================================================
 * READ
 * ============================================================
 */

router.get("/:conversationId/stream", ...auth, streamMessagesController);
router.get("/:conversationId", ...auth, getMessagesController);
router.patch("/:messageId/live-location", ...auth, rateLimit({ max: env.rateLimit.messageMax }), updateLiveLocationController);
router.patch("/:messageId/end-live-location", ...auth, rateLimit({ max: env.rateLimit.messageMax }), endLiveLocationController);

export default router;
