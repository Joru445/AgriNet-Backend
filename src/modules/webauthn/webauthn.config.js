import { env } from "../../config/env.js";

export const webauthnConfig = {
  rpName: env.webauthn.rpName,
  rpId: env.webauthn.rpId,
  origin: env.webauthn.origin,

  authenticatorSelection: {
    residentKey: "preferred",
    userVerification: "preferred",
  },

  supportedAlgorithmIDs: [-7, -257],

  challengeTimeoutMs: 300_000,

  maxCredentialsPerUser: 10,
};
