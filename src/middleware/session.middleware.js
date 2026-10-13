import { assertActiveSession } from "../modules/sessions/session.service.js";

export async function requireActiveDeviceSession(req, res, next) {
  try {
    const sessionId = req.headers["x-agrinet-session"];
    req.deviceSession = await assertActiveSession(req.user.uid, sessionId);
    next();
  } catch (error) {
    return res.status(error.statusCode || 401).json({
      success: false,
      code: error.code || "SESSION_INVALID",
      message: error.expose ? error.message : "Device session validation failed.",
    });
  }
}
