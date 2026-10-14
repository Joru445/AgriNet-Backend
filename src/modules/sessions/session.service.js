import { randomBytes, createHash } from "node:crypto";
import { EventEmitter } from "node:events";

import { adminAuth, db } from "../../config/firebase.js";

const ACTIVITY_INTERVAL_MS = 15 * 60 * 1000;
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;
const sessionEvents = new EventEmitter();
sessionEvents.setMaxListeners(0);

function revocationEvent(uid, sessionId) {
  return `${uid}:${sessionId}`;
}

export function subscribeToSessionRevocation(uid, sessionId, callback) {
  const event = revocationEvent(uid, sessionId);
  sessionEvents.once(event, callback);
  return () => sessionEvents.off(event, callback);
}

function notifySessionRevoked(uid, sessionId, code = "SESSION_REVOKED") {
  sessionEvents.emit(revocationEvent(uid, sessionId), code);
}

function createError(message, statusCode, code) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  error.expose = statusCode < 500;
  return error;
}

function sessionsRef(uid) {
  return db.collection("userSessions").doc(uid).collection("sessions");
}

function sessionRef(uid, sessionId) {
  return sessionsRef(uid).doc(sessionId);
}

function toDate(value) {
  return value?.toDate?.() || value || null;
}

function formatDate(value) {
  const date = toDate(value);
  return date instanceof Date ? date.toISOString() : null;
}

function safeString(value, maxLength = 160) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function parseUserAgent(userAgent = "") {
  const ua = safeString(userAgent, 512);
  const browser = /Edg\//.test(ua) ? "Microsoft Edge"
    : /Firefox\//.test(ua) ? "Firefox"
      : /Chrome\//.test(ua) ? "Chrome"
        : /Safari\//.test(ua) ? "Safari" : "Unknown browser";
  const operatingSystem = /Android/.test(ua) ? "Android"
    : /iPhone|iPad|iPod/.test(ua) ? "iOS"
      : /Windows/.test(ua) ? "Windows"
        : /Mac OS X/.test(ua) ? "macOS"
          : /Linux/.test(ua) ? "Linux" : "Unknown OS";
  const category = /iPad|Tablet/.test(ua) ? "tablet"
    : /Mobi|Android/.test(ua) ? "mobile" : "desktop";

  return { browser, operatingSystem, category };
}

function sessionView(id, data, currentSessionId) {
  return {
    id,
    browser: data.browser || "Unknown browser",
    operatingSystem: data.operatingSystem || "Unknown OS",
    deviceCategory: data.deviceCategory || "desktop",
    deviceDisplayName: data.deviceDisplayName || null,
    authenticationMethod: data.authenticationMethod || "Firebase",
    createdAt: formatDate(data.createdAt),
    lastActivityAt: formatDate(data.lastActivityAt),
    expiresAt: formatDate(data.expiresAt),
    revokedAt: formatDate(data.revokedAt),
    revokedReason: data.revokedReason || null,
    status: data.status || "active",
    isCurrent: id === currentSessionId,
  };
}

async function recordSecurityEvent(uid, event, sessionId, details = {}) {
  // Backend-only, metadata-only audit trail. Never persist Firebase tokens,
  // passwords, IP addresses, user agents, or raw opaque session handles.
  await db.collection("userSecurityEvents").doc(uid).collection("events").add({
    event,
    sessionFingerprint: sessionFingerprint(sessionId),
    reason: details.reason || null,
    createdAt: new Date(),
  });
}

export function createSessionId() {
  return randomBytes(32).toString("base64url");
}

export function sessionFingerprint(value) {
  return createHash("sha256").update(String(value || "missing")).digest("base64url");
}

export async function registerSession(uid, {
  sessionId,
  deviceKey,
  authenticationMethod,
  deviceDisplayName,
  userAgent,
}) {
  if (!SESSION_ID_PATTERN.test(sessionId || "")) {
    throw createError("A valid device session is required.", 400, "INVALID_SESSION_ID");
  }
  if (!SESSION_ID_PATTERN.test(deviceKey || "")) {
    throw createError("A valid device key is required.", 400, "INVALID_DEVICE_KEY");
  }

  const ref = sessionRef(uid, sessionId);
  const snapshot = await ref.get();
  const now = new Date();

  if (snapshot.exists) {
    const data = snapshot.data();
    if (data.deviceKeyHash !== sessionFingerprint(deviceKey)) {
      throw createError("This device session cannot be restored.", 401, "SESSION_BINDING_MISMATCH");
    }
    if (data.status === "revoked") {
      throw createError("This device session has been terminated.", 401, "SESSION_REVOKED");
    }

    const lastActivityAt = toDate(data.lastActivityAt);
    if (!lastActivityAt || now - lastActivityAt >= ACTIVITY_INTERVAL_MS) {
      await ref.update({ lastActivityAt: now, updatedAt: now });
    }
    recordSecurityEvent(uid, "session-restored", sessionId).catch(() => {});
    return sessionView(sessionId, { ...data, lastActivityAt: now }, sessionId);
  }

  const observed = parseUserAgent(userAgent);
  const data = {
    uid,
    deviceKeyHash: sessionFingerprint(deviceKey),
    browser: observed.browser,
    operatingSystem: observed.operatingSystem,
    deviceCategory: observed.category,
    // This label is descriptive only. It is never treated as device proof.
    deviceDisplayName: safeString(deviceDisplayName, 80) || null,
    authenticationMethod: safeString(authenticationMethod, 48) || "Firebase",
    status: "active",
    createdAt: now,
    lastActivityAt: now,
    expiresAt: null,
    revokedAt: null,
    revokedReason: null,
    updatedAt: now,
  };
  await ref.create(data);
  recordSecurityEvent(uid, "session-created", sessionId).catch(() => {});
  return sessionView(sessionId, data, sessionId);
}

export async function assertActiveSession(uid, sessionId) {
  if (!SESSION_ID_PATTERN.test(sessionId || "")) {
    recordSecurityEvent(uid, "invalid-session-rejected", "missing", { reason: "missing-or-malformed" }).catch(() => {});
    throw createError("A device session is required.", 401, "SESSION_REQUIRED");
  }
  const snapshot = await sessionRef(uid, sessionId).get();
  if (!snapshot.exists) {
    recordSecurityEvent(uid, "invalid-session-rejected", sessionId, { reason: "not-found" }).catch(() => {});
    throw createError("This device session is not recognized.", 401, "SESSION_NOT_FOUND");
  }
  const data = snapshot.data();
  const expiresAt = toDate(data.expiresAt);
  if (data.status !== "active" || (expiresAt && expiresAt <= new Date())) {
    recordSecurityEvent(uid, "invalid-session-rejected", sessionId, { reason: data.status || "expired" }).catch(() => {});
    throw createError("This device session has been terminated.", 401, "SESSION_REVOKED");
  }

  const lastActivityAt = toDate(data.lastActivityAt);
  if (!lastActivityAt || Date.now() - lastActivityAt.getTime() >= ACTIVITY_INTERVAL_MS) {
    // Deliberately throttled: this is at most one write per active session per
    // fifteen minutes, rather than one write for every protected request.
    sessionRef(uid, sessionId).update({ lastActivityAt: new Date(), updatedAt: new Date() }).catch(() => {});
  }
  return { id: sessionId, ...data };
}

export async function listSessions(uid, currentSessionId) {
  const snapshot = await sessionsRef(uid).orderBy("lastActivityAt", "desc").get();
  return snapshot.docs.map((doc) => sessionView(doc.id, doc.data(), currentSessionId));
}

export async function getSession(uid, sessionId, currentSessionId) {
  const snapshot = await sessionRef(uid, sessionId).get();
  if (!snapshot.exists) throw createError("Session not found.", 404, "SESSION_NOT_FOUND");
  return sessionView(sessionId, snapshot.data(), currentSessionId);
}

export async function revokeSession(uid, sessionId, reason = "remote-logout") {
  const ref = sessionRef(uid, sessionId);
  const snapshot = await ref.get();
  if (!snapshot.exists) return { revoked: false, alreadyRevoked: true };
  const data = snapshot.data();
  if (data.status === "revoked") return { revoked: false, alreadyRevoked: true };
  await ref.update({
    status: "revoked",
    revokedAt: new Date(),
    revokedReason: reason,
    updatedAt: new Date(),
  });
  notifySessionRevoked(uid, sessionId);
  recordSecurityEvent(uid, "session-terminated", sessionId, { reason }).catch(() => {});
  return { revoked: true, alreadyRevoked: false };
}

export async function revokeOtherSessions(uid, currentSessionId) {
  const snapshot = await sessionsRef(uid).where("status", "==", "active").get();
  const batch = db.batch();
  let count = 0;
  for (const doc of snapshot.docs) {
    if (doc.id === currentSessionId) continue;
    batch.update(doc.ref, {
      status: "revoked", revokedAt: new Date(), revokedReason: "logout-others", updatedAt: new Date(),
    });
    notifySessionRevoked(uid, doc.id);
    count += 1;
  }
  if (count) await batch.commit();
  if (count) recordSecurityEvent(uid, "other-sessions-revoked", currentSessionId, { reason: "logout-others" }).catch(() => {});
  return { count };
}

export async function revokeAllSessions(uid) {
  const snapshot = await sessionsRef(uid).where("status", "==", "active").get();
  const batch = db.batch();
  for (const doc of snapshot.docs) {
    batch.update(doc.ref, {
      status: "revoked", revokedAt: new Date(), revokedReason: "logout-all", updatedAt: new Date(),
    });
    notifySessionRevoked(uid, doc.id);
  }
  if (!snapshot.empty) await batch.commit();

  // Firebase only supports user-wide refresh-token revocation. It is correct
  // for "log out all devices", never for selective device termination.
  await adminAuth.revokeRefreshTokens(uid);
  recordSecurityEvent(uid, "all-sessions-revoked", "all", { reason: "logout-all" }).catch(() => {});
  return { count: snapshot.size };
}
