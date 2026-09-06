import { Router } from "express";
import { authenticate } from "../../middleware/auth.middleware.js";
import { requireActiveAccount } from "../../middleware/authorization.middleware.js";
import {
  handleRegisterInstallation,
  handleRemoveInstallation,
} from "./push.controller.js";

const router = Router();

router.use(authenticate);
router.use(requireActiveAccount);

router.post("/installations", handleRegisterInstallation);
router.delete("/installations/:installationId", handleRemoveInstallation);

export default router;
