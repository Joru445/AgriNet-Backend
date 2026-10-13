import {
  getSession,
  listSessions,
  registerSession,
  revokeAllSessions,
  revokeOtherSessions,
  revokeSession,
} from "./session.service.js";
import { sendError, sendSuccess } from "../../utils/response.js";

const sessionId = (req) => req.headers["x-agrinet-session"];
const authenticationMethod = (provider) => ({
  "google.com": "Google",
  "facebook.com": "Facebook",
  password: "Password",
  phone: "Phone",
}[provider] || "Firebase");

export async function registerCurrentSession(req, res) {
  try {
    const session = await registerSession(req.user.uid, {
      ...req.body,
      sessionId: sessionId(req),
      authenticationMethod: authenticationMethod(req.user.signInProvider),
      userAgent: req.get("user-agent"),
    });
    sendSuccess(res, { data: { session }, status: 201 });
  } catch (error) {
    sendError(res, error);
  }
}

export async function listCurrentUserSessions(req, res) {
  try {
    const sessions = await listSessions(req.user.uid, sessionId(req));
    sendSuccess(res, { data: { sessions } });
  } catch (error) {
    sendError(res, error);
  }
}

export async function getCurrentSession(req, res) {
  try {
    const session = await getSession(req.user.uid, sessionId(req), sessionId(req));
    sendSuccess(res, { data: { session } });
  } catch (error) {
    sendError(res, error);
  }
}

export async function removeSession(req, res) {
  try {
    const result = await revokeSession(req.user.uid, req.params.sessionId);
    sendSuccess(res, { data: result });
  } catch (error) {
    sendError(res, error);
  }
}

export async function logoutOtherSessions(req, res) {
  try {
    const result = await revokeOtherSessions(req.user.uid, sessionId(req));
    sendSuccess(res, { data: result });
  } catch (error) {
    sendError(res, error);
  }
}

export async function logoutAllSessions(req, res) {
  try {
    const result = await revokeAllSessions(req.user.uid);
    sendSuccess(res, { data: result });
  } catch (error) {
    sendError(res, error);
  }
}
