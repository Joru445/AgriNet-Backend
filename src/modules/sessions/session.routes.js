import { Router } from "express";

import { authenticate } from "../../middleware/auth.middleware.js";
import { requireActiveAccount } from "../../middleware/authorization.middleware.js";
import { rateLimit } from "../../middleware/rate-limit.middleware.js";
import { env } from "../../config/env.js";
import {
  getCurrentSession,
  listCurrentUserSessions,
  logoutAllSessions,
  logoutOtherSessions,
  registerCurrentSession,
  removeSession,
} from "./session.controller.js";

const router = Router();
const readLimit = rateLimit({ max: env.rateLimit.max });
const destructiveLimit = rateLimit({ max: env.rateLimit.destructiveMax });

// Registration is the narrow bootstrap endpoint. All other protected API
// requests are checked by authenticate against this server-managed registry.
router.post("/", authenticate, requireActiveAccount, destructiveLimit, registerCurrentSession);
router.get("/", authenticate, requireActiveAccount, readLimit, listCurrentUserSessions);
router.get("/current", authenticate, requireActiveAccount, readLimit, getCurrentSession);
router.delete("/:sessionId", authenticate, requireActiveAccount, destructiveLimit, removeSession);
router.post("/logout-others", authenticate, requireActiveAccount, destructiveLimit, logoutOtherSessions);
router.post("/logout-all", authenticate, requireActiveAccount, destructiveLimit, logoutAllSessions);

export default router;
