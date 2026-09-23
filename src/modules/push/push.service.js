import { db, adminMessaging } from "../../config/firebase.js";
import { env } from "../../config/env.js";

function createError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  if (statusCode < 500) {
    error.expose = true;
  }
  return error;
}

function installationsRef(uid) {
  return db.collection("users").doc(uid).collection("installations");
}

function maskToken(token) {
  if (!token || typeof token !== "string") return "none";
  if (token.length <= 12) return token;
  return `${token.substring(0, 8)}...${token.substring(token.length - 4)}`;
}

// ============================================================
// REGISTER INSTALLATION
// ============================================================

export async function registerInstallation(uid, { fcmToken, installationId, platform, userAgent }) {
  if (!uid || typeof uid !== "string") {
    throw createError("User ID is required.", 400);
  }

  if (!fcmToken || typeof fcmToken !== "string") {
    throw createError("FCM token is required.", 400);
  }

  if (!installationId || typeof installationId !== "string") {
    throw createError("Installation ID is required.", 400);
  }

  const ref = installationsRef(uid).doc(installationId);
  const snap = await ref.get();

  if (snap.exists) {
    const existing = snap.data();
    const existingCreatedAt = existing.createdAt || new Date();

    // Skip write if token is unchanged — avoids unnecessary Firestore writes
    // on repeated login/refresh with the same browser/device.
    if (existing.fcmToken === fcmToken) {
      // Only update lastSeenAt if it's stale (> 1 hour old)
      const lastSeen = existing.lastSeenAt?.toMillis?.() || 0;
      if (Date.now() - lastSeen > 3600000) {
        await ref.set({
          fcmToken,
          platform: platform || existing.platform || "web",
          userAgent: userAgent || existing.userAgent || "",
          createdAt: existingCreatedAt,
          lastSeenAt: new Date(),
        }, { merge: true });
      }
      return { installationId };
    }

    await ref.set({
      fcmToken,
      platform: platform || "web",
      userAgent: userAgent || "",
      createdAt: existingCreatedAt,
      lastSeenAt: new Date(),
    });
  } else {
    await ref.set({
      fcmToken,
      platform: platform || "web",
      userAgent: userAgent || "",
      createdAt: new Date(),
      lastSeenAt: new Date(),
    });
  }

  return { installationId };
}

// ============================================================
// REMOVE INSTALLATION
// ============================================================

export async function removeInstallation(uid, installationId) {
  if (!uid || typeof uid !== "string") {
    throw createError("User ID is required.", 400);
  }

  if (!installationId || typeof installationId !== "string") {
    throw createError("Installation ID is required.", 400);
  }

  const ref = installationsRef(uid).doc(installationId);
  const snap = await ref.get();

  if (snap.exists) {
    await ref.delete();
  }

  return { success: true };
}

// ============================================================
// SEND PUSH NOTIFICATION
// ============================================================

/**
 * Sends FCM push notifications to all installations of a recipient.
 * Failures are logged and do not throw — push is best-effort.
 *
 * Stale tokens (NOT_FOUND, invalid registration) are automatically
 * removed from the installations subcollection.
 */
export async function sendPushNotification(recipientId, { title, data = {} }) {
  if (!recipientId || !title) {
    console.warn("[FCM] sendPushNotification skipped: missing recipientId or title");
    return;
  }

  try {
    const snapshot = await installationsRef(recipientId).get();

    if (snapshot.empty) {
      console.warn(`[FCM] No installations found for recipient ${recipientId}. User may not have enabled push notifications.`);
      return;
    }

    const tokens = [];
    const tokenToDoc = {};

    for (const doc of snapshot.docs) {
      const inst = doc.data();
      const hasToken = Boolean(inst.fcmToken);
      console.log(
        `[FCM] Installation ${doc.id} for ${recipientId}: ` +
        `hasToken=${hasToken}, token=${maskToken(inst.fcmToken)}, ` +
        `platform=${inst.platform || "unknown"}`
      );
      if (inst.fcmToken) {
        tokens.push(inst.fcmToken);
        tokenToDoc[inst.fcmToken] = doc.ref;
      }
    }

    if (tokens.length === 0) {
      console.warn(`[FCM] ${snapshot.docs.length} installation(s) found but none have valid FCM tokens for recipient ${recipientId}`);
      return;
    }

    console.log(
      `[FCM] Sending push to recipient ${recipientId}: ` +
      `${tokens.length} token(s), title="${title}", ` +
      `eventKey=${data.eventKey || data.messageId || "none"}`
    );

    const siteUrl = env.cors.origins[0] || "https://agrinet.website";

    const tag = data.messageId
      ? `message-${data.messageId}`
      : data.eventKey || "agrinet-notification";

    // All values in `data` must be strings for FCM data-only payloads.
    // Include `title` in data so the service worker can read it —
    // payload.data.title is the primary source for notification title.
    const stringifiedData = Object.fromEntries(
      Object.entries({ ...data, title, tag }).map(([k, v]) => [k, String(v)])
    );

    const message = {
      tokens,
      data: stringifiedData,
      webpush: {
        fcmOptions: { link: siteUrl },
      },
    };

    const response = await adminMessaging.sendEachForMulticast(message);

    console.log(
      `[FCM] Accepted for ${recipientId}: ` +
      `success=${response.successCount}, failure=${response.failureCount}`
    );

    const staleTokens = [];

    response.responses.forEach((res, idx) => {
      if (!res.success) {
        const err = res.error;
        const code = err?.code || "";
        console.warn(
          `[FCM] Token ${maskToken(tokens[idx])} failed: ` +
          `code=${code}, message=${err?.message || "unknown"}`
        );

        if (
          code.includes("registration-token-not-registered") ||
          code.includes("invalid-registration-token") ||
          code.includes("registration-token-not-valid")
        ) {
          staleTokens.push(tokenToDoc[tokens[idx]]);
        }
      }
    });

    if (staleTokens.length > 0) {
      console.log(`[FCM] Removing ${staleTokens.length} stale token(s) for recipient ${recipientId}`);
      const batch = db.batch();
      for (const docRef of staleTokens) {
        batch.delete(docRef);
      }
      await batch.commit();
    }
  } catch (err) {
    console.error("[FCM] sendPushNotification failed:", err);
  }
}
