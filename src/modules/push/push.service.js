import { db, adminMessaging } from "../../config/firebase.js";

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

  const existingCreatedAt = snap.exists ? snap.data().createdAt : new Date();

  await ref.set({
    fcmToken,
    platform: platform || "web",
    userAgent: userAgent || "",
    createdAt: existingCreatedAt,
    lastSeenAt: new Date(),
  });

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
export async function sendPushNotification(recipientId, { title, body, data = {} }) {
  if (!recipientId || !title) return;

  try {
    const snapshot = await installationsRef(recipientId).get();

    if (snapshot.empty) return;

    const tokens = [];
    const tokenToDoc = {};

    for (const doc of snapshot.docs) {
      const inst = doc.data();
      if (inst.fcmToken) {
        tokens.push(inst.fcmToken);
        tokenToDoc[inst.fcmToken] = doc.ref;
      }
    }

    if (tokens.length === 0) return;

    const message = {
      tokens,
      notification: { title, body },
      data: Object.fromEntries(
        Object.entries(data).map(([k, v]) => [k, String(v)])
      ),
      webpush: {
        fcmOptions: { uri: "https://agrinet-frontend.vercel.app" },
      },
    };

    const response = await adminMessaging.sendEachForMulticast(message);

    const staleTokens = [];

    response.responses.forEach((res, idx) => {
      if (!res.success) {
        const err = res.error;
        const code = err?.code || "";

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
      const batch = db.batch();
      for (const docRef of staleTokens) {
        batch.delete(docRef);
      }
      await batch.commit();
    }
  } catch (err) {
    console.warn("Failed to send push notification:", err);
  }
}
