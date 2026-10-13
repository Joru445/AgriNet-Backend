import { Router } from "express";

import { authenticate } from "../../middleware/auth.middleware.js";
import { requireActiveDeviceSession } from "../../middleware/session.middleware.js";
import {
  requireActiveAccount,
} from "../../middleware/authorization.middleware.js";

const router = Router();

router.get(
  "/me",
  authenticate,
  requireActiveDeviceSession,
  requireActiveAccount,
  (req, res) => {
    res.status(200).json({
      success: true,
      user: req.user,
    });
  },
);

export default router;
