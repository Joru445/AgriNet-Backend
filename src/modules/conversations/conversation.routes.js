import { Router } from "express";

import { authenticate } from "../../middleware/auth.middleware.js";
import { requireActiveAccount } from "../../middleware/authorization.middleware.js";
import { rateLimit } from "../../middleware/rate-limit.middleware.js";
import { env } from "../../config/env.js";

import {
  getConversationsController,
  getConversationByIdController,
  findOrCreateConversationController,
  markConversationAsReadController,
} from "./conversation.controller.js";

const router = Router();

const auth = [authenticate, requireActiveAccount];

/*
 * ============================================================
 * READ
 * ============================================================
 */

router.get("/", ...auth, getConversationsController);
router.get("/:id", ...auth, getConversationByIdController);

/*
 * ============================================================
 * WRITE
 * ============================================================
 */

router.post("/", ...auth, rateLimit({ max: env.rateLimit.writeMax }), findOrCreateConversationController);
router.patch("/:id/read", ...auth, rateLimit({ max: env.rateLimit.messageMax }), markConversationAsReadController);

export default router;
