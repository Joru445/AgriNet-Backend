import { Router } from "express";

import { authenticate } from "../../middleware/auth.middleware.js";
import { requireActiveAccount } from "../../middleware/authorization.middleware.js";

import {
  getNotificationsController,
  markNotificationReadController,
  markAllNotificationsReadController,
  streamNotificationsController,
} from "./notification.controller.js";

const router = Router();

const auth = [authenticate, requireActiveAccount];

/*
 * ============================================================
 * READ
 * ============================================================
 */

router.get("/", ...auth, getNotificationsController);
router.get("/stream", ...auth, streamNotificationsController);

/*
 * ============================================================
 * UPDATE
 * ============================================================
 */

router.patch("/read-all", ...auth, markAllNotificationsReadController);
router.patch("/:id/read", ...auth, markNotificationReadController);

export default router;
