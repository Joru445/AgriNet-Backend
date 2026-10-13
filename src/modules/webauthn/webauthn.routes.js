import { Router } from "express";

import { authenticate } from "../../middleware/auth.middleware.js";
import {
  requireActiveAccount,
} from "../../middleware/authorization.middleware.js";
import { rateLimit } from "../../middleware/rate-limit.middleware.js";
import { requireActiveDeviceSession } from "../../middleware/session.middleware.js";
import {
  getRegistrationOptions,
  verifyRegistration,
  getAuthenticationOptions,
  verifyAuthentication,
  listPasskeys,
  removePasskey,
} from "./webauthn.controller.js";

const router = Router();

const registrationRateLimit = rateLimit({
  max: 10,
  windowMs: 60_000,
  message: "Too many registration attempts. Please try again later.",
});

const authenticationRateLimit = rateLimit({
  max: 10,
  windowMs: 60_000,
  message: "Too many authentication attempts. Please try again later.",
});

const credentialReadRateLimit = rateLimit({
  max: 30,
  windowMs: 60_000,
  message: "Too many requests. Please try again later.",
});

const credentialDeleteRateLimit = rateLimit({
  max: 10,
  windowMs: 60_000,
  message: "Too many delete requests. Please try again later.",
});

router.post(
  "/register/options",
  authenticate,
  requireActiveDeviceSession,
  requireActiveAccount,
  registrationRateLimit,
  getRegistrationOptions,
);

router.post(
  "/register/verify",
  authenticate,
  requireActiveDeviceSession,
  requireActiveAccount,
  registrationRateLimit,
  verifyRegistration,
);

router.post(
  "/authenticate/options",
  authenticationRateLimit,
  getAuthenticationOptions,
);

router.post(
  "/authenticate/verify",
  authenticationRateLimit,
  verifyAuthentication,
);

router.get(
  "/passkeys",
  authenticate,
  requireActiveDeviceSession,
  requireActiveAccount,
  credentialReadRateLimit,
  listPasskeys,
);

router.delete(
  "/passkeys/:credentialId",
  authenticate,
  requireActiveDeviceSession,
  requireActiveAccount,
  credentialDeleteRateLimit,
  removePasskey,
);

export default router;
