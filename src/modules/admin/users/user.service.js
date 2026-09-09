import { db } from "../../../config/firebase.js";
import { createNotificationFireAndForget, getSystemNotificationId } from "../../notifications/notification.service.js";
import { createAuditLog } from "../audit/audit.service.js";

const ALLOWED_STATUSES = ["active", "suspended"];

// Suspension durations in milliseconds
const DURATION_PRESETS = {
  "1d": 1 * 24 * 60 * 60 * 1000,
  "3d": 3 * 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "14d": 14 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
  "permanent": null,
};

/**
 * Determine the effective suspension status.
 *
 * An expired suspension is treated as active.
 * This does NOT require a realtime listener or Cloud Function.
 */
export function getEffectiveStatus(userData) {
  if (userData.status !== "suspended") {
    return userData.status;
  }

  const suspension = userData.suspension;
  if (!suspension || !suspension.expiresAt) {
    // Permanent suspension
    return "suspended";
  }

  const expiresAt = suspension.expiresAt?.toDate?.() ?? suspension.expiresAt;
  if (expiresAt instanceof Date && expiresAt.getTime() <= Date.now()) {
    return "active";
  }

  return "suspended";
}

/**
 * Update user status with suspension details.
 *
 * Supports:
 * - Temporary suspension with duration
 * - Permanent suspension
 * - Lifting suspension
 * - Audit trail via suspension history
 *
 * Server calculates expiration timestamp from duration.
 * Does NOT accept arbitrary expiresAt from client.
 */
export async function updateUserStatus(uid, status, requesterUid, options = {}) {
  if (!uid) {
    const error = new Error("User UID is required.");
    error.statusCode = 400;
    error.expose = true;
    throw error;
  }

  if (uid === requesterUid) {
    const error = new Error(
      "You cannot change your own account status.",
    );
    error.statusCode = 400;
    error.expose = true;
    throw error;
  }

  if (!ALLOWED_STATUSES.includes(status)) {
    const error = new Error("Invalid user status.");
    error.statusCode = 400;
    error.expose = true;
    throw error;
  }

  const userRef = db.collection("users").doc(uid);

  const userSnapshot = await userRef.get();

  if (!userSnapshot.exists) {
    const error = new Error("User not found.");
    error.statusCode = 404;
    error.expose = true;
    throw error;
  }

  const userData = userSnapshot.data();
  const now = new Date();

  const updates = {
    status,
    updatedAt: now,
  };

  if (status === "suspended") {
    const { duration, reason, durationPreset } = options;

    if (!reason || typeof reason !== "string" || reason.trim().length === 0) {
      const error = new Error("Suspension reason is required.");
      error.statusCode = 400;
      error.expose = true;
      throw error;
    }

    const trimmedReason = reason.trim();
    if (trimmedReason.length > 500) {
      const error = new Error("Suspension reason must be 500 characters or less.");
      error.statusCode = 400;
      error.expose = true;
      throw error;
    }

    let expiresAt = null;

    if (durationPreset === "permanent" || duration === null) {
      // Permanent suspension
      expiresAt = null;
    } else if (durationPreset && DURATION_PRESETS[durationPreset] !== undefined) {
      // Use preset
      const durationMs = DURATION_PRESETS[durationPreset];
      if (durationMs !== null) {
        expiresAt = new Date(now.getTime() + durationMs);
      }
    } else if (typeof duration === "number" && duration > 0) {
      // Custom duration in milliseconds (validated: max 400 days)
      const maxDuration = 400 * 24 * 60 * 60 * 1000;
      const clampedDuration = Math.min(duration, maxDuration);
      expiresAt = new Date(now.getTime() + clampedDuration);
    } else {
      const error = new Error("Invalid suspension duration.");
      error.statusCode = 400;
      error.expose = true;
      throw error;
    }

    updates.suspension = {
      startedAt: now,
      expiresAt,
      reason: trimmedReason,
      suspendedBy: requesterUid,
    };

    // Add to suspension history
    const historyEntry = {
      action: "suspended",
      startedAt: now,
      expiresAt,
      reason: trimmedReason,
      performedBy: requesterUid,
      timestamp: now,
    };

    // Append to suspensionHistory array (cap at 20 entries)
    const currentHistory = userData.suspensionHistory || [];
    updates.suspensionHistory = [...currentHistory, historyEntry].slice(-20);

    // Notify the user
    const userName = userData.fullname || "User";
    const durationText = expiresAt
      ? `until ${expiresAt.toLocaleDateString()}`
      : "permanently";
    createNotificationFireAndForget({
      notificationId: getSystemNotificationId(uid, "suspended"),
      recipientId: uid,
      actorId: requesterUid,
      type: "system",
      title: "Account Suspended",
      body: `Hello ${userName}, your account has been suspended ${durationText}. Reason: ${trimmedReason}`,
      entityType: "user",
      entityId: uid,
      data: { action: "suspended", reason: trimmedReason },
    });
  } else if (status === "active") {
    // Lifting suspension
    const currentSuspension = userData.suspension;
    if (currentSuspension) {
      updates.suspension = null;

      // Add to suspension history
      const historyEntry = {
        action: "lifted",
        liftedAt: now,
        liftedBy: requesterUid,
        timestamp: now,
      };

      const currentHistory = userData.suspensionHistory || [];
      updates.suspensionHistory = [...currentHistory, historyEntry].slice(-20);

      // Notify the user
      const userName = userData.fullname || "User";
      createNotificationFireAndForget({
        notificationId: getSystemNotificationId(uid, "lifted"),
        recipientId: uid,
        actorId: requesterUid,
        type: "system",
        title: "Suspension Lifted",
        body: `Hello ${userName}, your account suspension has been lifted. Your account is now active.`,
        entityType: "user",
        entityId: uid,
        data: { action: "lifted" },
      });
    }
  }

  await userRef.update(updates);

  createAuditLog({
    adminId: requesterUid,
    action: status === "suspended" ? "user_suspended" : "user_suspension_lifted",
    targetType: "user",
    targetId: uid,
    metadata: {
      reason: updates.suspension?.reason || null,
      expiresAt: updates.suspension?.expiresAt || null,
      previousStatus: userData.status,
    },
  });

  return {
    uid,
    status,
    suspension: updates.suspension || null,
  };
}
