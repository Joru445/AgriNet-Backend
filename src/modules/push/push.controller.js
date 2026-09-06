import { registerInstallation, removeInstallation } from "./push.service.js";
import { sendSuccess, sendError } from "../../utils/response.js";

// ============================================================
// POST /api/push/installations
// ============================================================

export async function handleRegisterInstallation(req, res) {
  try {
    const { fcmToken, installationId, platform, userAgent } = req.body;

    const result = await registerInstallation(req.user.uid, {
      fcmToken,
      installationId,
      platform,
      userAgent,
    });

    sendSuccess(res, result, 201);
  } catch (err) {
    sendError(res, err);
  }
}

// ============================================================
// DELETE /api/push/installations/:installationId
// ============================================================

export async function handleRemoveInstallation(req, res) {
  try {
    const { installationId } = req.params;

    const result = await removeInstallation(req.user.uid, installationId);

    sendSuccess(res, result);
  } catch (err) {
    sendError(res, err);
  }
}
