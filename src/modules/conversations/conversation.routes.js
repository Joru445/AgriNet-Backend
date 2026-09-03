import { Router } from "express";

import { authenticate } from "../../middleware/auth.middleware.js";
import { requireActiveAccount } from "../../middleware/authorization.middleware.js";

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

router.post("/", ...auth, findOrCreateConversationController);
router.patch("/:id/read", ...auth, markConversationAsReadController);

export default router;
