import { Router } from "express";
import { authenticate } from "../../middleware/auth.middleware.js";
import { requireActiveAccount } from "../../middleware/authorization.middleware.js";
import { rateLimit } from "../../middleware/rate-limit.middleware.js";
import { env } from "../../config/env.js";
import {
  handleRegisterInstallation,
  handleRemoveInstallation,
} from "./push.controller.js";

const router = Router();

router.use(authenticate);
router.use(requireActiveAccount);

const writeLimit = rateLimit({ max: env.rateLimit.writeMax });

router.post("/installations", writeLimit, handleRegisterInstallation);
router.delete("/installations/:installationId", writeLimit, handleRemoveInstallation);

export default router;
