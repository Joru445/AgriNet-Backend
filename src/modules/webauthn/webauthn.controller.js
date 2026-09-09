import * as webauthnService from "./webauthn.service.js";
import { adminAuth } from "../../config/firebase.js";
import { sendSuccess } from "../../utils/response.js";

export async function getRegistrationOptions(req, res, next) {
  try {
    const { uid, email } = req.user;
    const displayName = req.user.email || "User";

    const options = await webauthnService.generateRegistrationOpts(
      uid,
      email,
      displayName,
    );

    sendSuccess(res, { data: options });
  } catch (error) {
    next(error);
  }
}

export async function verifyRegistration(req, res, next) {
  try {
    const { uid } = req.user;
    const { response } = req.body;

    if (!response) {
      return res.status(400).json({
        success: false,
        message: "Registration response is required.",
      });
    }

    const result = await webauthnService.verifyRegistrationResponse(
      uid,
      response,
    );

    sendSuccess(res, { data: result });
  } catch (error) {
    next(error);
  }
}

export async function getAuthenticationOptions(req, res, next) {
  try {
    const { email } = req.body || {};

    const { options, challengeKey } =
      await webauthnService.generateAuthenticationOpts(email);

    sendSuccess(res, { data: { options, challengeKey } });
  } catch (error) {
    next(error);
  }
}

export async function verifyAuthentication(req, res, next) {
  try {
    const { response, challengeKey } = req.body;

    if (!response || !challengeKey) {
      return res.status(400).json({
        success: false,
        message: "Response and challengeKey are required.",
      });
    }

    const { uid } = await webauthnService.verifyAuthenticationResponse(
      response,
      challengeKey,
    );

    const customToken = await adminAuth.createCustomToken(uid, {
      passkey: true,
    });

    sendSuccess(res, { data: { customToken } });
  } catch (error) {
    next(error);
  }
}

export async function listPasskeys(req, res, next) {
  try {
    const { uid } = req.user;

    const passkeys = await webauthnService.getUserPasskeys(uid);

    sendSuccess(res, { data: passkeys });
  } catch (error) {
    next(error);
  }
}

export async function removePasskey(req, res, next) {
  try {
    const { uid } = req.user;
    const { credentialId } = req.params;

    await webauthnService.deletePasskey(uid, credentialId);

    sendSuccess(res, { message: "Passkey removed." });
  } catch (error) {
    next(error);
  }
}
