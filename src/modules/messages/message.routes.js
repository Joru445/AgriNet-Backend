import { Router } from "express";

import { authenticate } from "../../middleware/auth.middleware.js";
import { requireActiveAccount } from "../../middleware/authorization.middleware.js";

import {
  sendMessageController,
  getMessagesController,
} from "./message.controller.js";

const router = Router();

const auth = [authenticate, requireActiveAccount];

/*
 * ============================================================
 * WRITE
 * ============================================================
 */

router.post("/", ...auth, sendMessageController);

/*
 * ============================================================
 * READ
 * ============================================================
 */

router.get("/:conversationId", ...auth, getMessagesController);

export default router;
