import { db } from "../../config/firebase.js";
import { FieldValue } from "firebase-admin/firestore";
import { sendPushNotification } from "../push/push.service.js";

const MAX_PAGE_SIZE = 50;
const DEFAULT_PAGE_SIZE = 20;

// ============================================================
// NOTIFICATION CATEGORIES
// ============================================================

const NOTIFICATION_CATEGORY_MAP = {
  message: "messages",
  inquiry: "transactions",
  transaction: "transactions",
  group: "groups",
};

export function getNotificationCategory(type) {
  return NOTIFICATION_CATEGORY_MAP[type] || null;
}

// ============================================================
// NOTIFICATION PREFERENCE CHECK
// ============================================================

/**
 * Checks whether the recipient has enabled notifications for
 * the given category. Defaults to enabled when the preference
 * is not set (existing users continue receiving notifications).
 *
 * @param {string} recipientId - The notification recipient's UID
 * @param {string|null} category - The notification category
 * @returns {Promise<boolean>} Whether notifications are enabled
 */
async function checkNotificationPreference(recipientId, category) {
  if (!category) return true;

  try {
    const userDoc = await db.collection("users").doc(recipientId).get();

    if (!userDoc.exists) return true;

    const prefs = userDoc.data().notificationPreferences;

    if (!prefs || typeof prefs !== "object") return true;

    if (category in prefs) {
      return prefs[category] === true;
    }

    return true;
  } catch {
    return true;
  }
}

function createError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  if (statusCode < 500) {
    error.expose = true;
  }
  return error;
}

function serializeTimestamp(ts) {
  if (!ts) return null;
  if (typeof ts.toMillis === "function") return ts.toMillis();
  if (ts.seconds != null) return ts.seconds * 1000;
  return null;
}

function serializeNotification(doc) {
  const data = doc.data();
  return {
    id: doc.id,
    recipientId: data.recipientId,
    actorId: data.actorId,
    type: data.type,
    title: data.title,
    body: data.body,
    entityType: data.entityType ?? null,
    entityId: data.entityId ?? null,
    data: data.data ?? {},
    senderAvatar: data.senderAvatar ?? null,
    senderName: data.senderName ?? null,
    read: data.read,
    createdAt: serializeTimestamp(data.createdAt),
  };
}

// ============================================================
// DETERMINISTIC NOTIFICATION IDs
// ============================================================

export function getInquiryNotificationId(inquiryId, eventType, recipientId) {
  if (!inquiryId || !eventType || !recipientId) return null;
  return `inquiry_${inquiryId}_${eventType}_${recipientId}`;
}

export function getReportNotificationId(reportId, eventType, recipientId) {
  if (!reportId || !eventType || !recipientId) return null;
  return `report_${reportId}_${eventType}_${recipientId}`;
}

export function getMessageNotificationId(conversationId, recipientId) {
  if (!conversationId || !recipientId) return null;
  return `message_${conversationId}_${recipientId}`;
}

export function getSystemNotificationId(recipientId, eventType) {
  if (!recipientId || !eventType) return null;
  return `system_${recipientId}_${eventType}`;
}

export function getGroupNotificationId(groupId, eventType, recipientId) {
  if (!groupId || !eventType || !recipientId) return null;
  return `group_${groupId}_${eventType}_${recipientId}`;
}

// ============================================================
// WHITELISTED NOTIFICATION FIELDS
// ============================================================

const ALLOWED_TYPES = [
  "message",
  "inquiry",
  "system",
  "review",
  "transaction",
  "verification",
  "product",
  "group",
];

function validateNotificationData(data) {
  if (!data.recipientId || typeof data.recipientId !== "string") {
    throw createError("Notification recipient is required.", 400);
  }

  if (!data.actorId || typeof data.actorId !== "string") {
    throw createError("Notification actor is required.", 400);
  }

  if (data.actorId === data.recipientId) {
    throw createError("Cannot create notification for self.", 400);
  }

  if (!data.type || !ALLOWED_TYPES.includes(data.type)) {
    throw createError(`Invalid notification type "${data.type}".`, 400);
  }

  if (!data.title || typeof data.title !== "string") {
    throw createError("Notification title is required.", 400);
  }

  if (typeof data.body !== "string") {
    throw createError("Notification body must be a string.", 400);
  }
}

// ============================================================
// CREATE NOTIFICATION
// ============================================================

export async function createNotification({
  notificationId,
  recipientId,
  actorId,
  type,
  title,
  body = "",
  entityType = null,
  entityId = null,
  data = {},
  senderAvatar = null,
  senderName = null,
}) {
  validateNotificationData({
    recipientId,
    actorId,
    type,
    title,
    body,
  });

  const notificationData = {
    recipientId,
    actorId,
    type,
    title,
    body,
    entityType,
    entityId,
    data,
    read: false,
    createdAt: FieldValue.serverTimestamp(),
  };

  if (senderAvatar) notificationData.senderAvatar = senderAvatar;
  if (senderName) notificationData.senderName = senderName;

  const ref = notificationId
    ? db.collection("notifications").doc(notificationId)
    : db.collection("notifications").doc();

  const isDuplicate = Boolean(notificationId);

  await ref.set(notificationData);

  console.log(
    `[Notification] eventKey=${ref.id} recipient=${recipientId} type=${type} created=true duplicate=${isDuplicate}`
  );

  return ref.id;
}

// ============================================================
// SEND PUSH ONLY (NO FIRESTORE DOCUMENT)
// ============================================================

/**
 * Sends an FCM push notification WITHOUT creating a Firestore notification document.
 *
 * DESIGN DECISION: Message notifications are FCM-only.
 *
 * Reasoning:
 * - Messages are ephemeral — the conversation is the source of truth
 * - Messages have high volume — persisting each as a Firestore doc causes write amplification
 * - The conversation list already shows unread counts and last message preview
 * - FCM push is sufficient for real-time message delivery
 * - Deterministic notification IDs are NOT needed (no Firestore doc to deduplicate)
 *
 * Other notification types (inquiry, transaction, review, etc.) DO persist a
 * Firestore document via createNotificationFireAndForget() because:
 * - They are lower volume
 * - They appear in the in-app notification bell/list
 * - They need read/unread tracking and pagination
 *
 * @param {Object} params
 * @param {string} params.recipientId - UID of the notification recipient
 * @param {string} params.type - Notification type (used for preference lookup)
 * @param {string} params.title - Push notification title (e.g., sender name)
 * @param {string} params.body - Push notification body (e.g., message preview)
 * @param {Object} [params.data] - Arbitrary data payload for deep-linking
 */
export function sendNotificationPushOnly({
  recipientId,
  type,
  title,
  body = "",
  data = {},
}) {
  const category = getNotificationCategory(type);

  checkNotificationPreference(recipientId, category)
    .then((enabled) => {
      if (!enabled) return;
      sendPushNotification(recipientId, { title, data: { ...data, body } });
    })
    .catch((err) => {
      console.warn("Failed to send push notification:", err);
    });
}

// ============================================================
// CREATE NOTIFICATION (FIRE-AND-FORGET)
// ============================================================

/**
 * Creates a notification without blocking the caller.
 * Failures are logged but do not affect the caller.
 *
 * Checks recipient notification preferences before creating.
 * If the recipient has disabled the notification category,
 * the notification is not created and no push is sent.
 *
 * DESIGN: Used for inquiry, transaction, review, verification, and product
 * notifications. These are persisted to Firestore for in-app display in the
 * notification bell/list. Message notifications use sendNotificationPushOnly()
 * instead — they are FCM-only because the conversation is the source of truth.
 */
export function createNotificationFireAndForget({
  notificationId,
  recipientId,
  actorId,
  type,
  title,
  body = "",
  entityType = null,
  entityId = null,
  data = {},
  senderAvatar = null,
  senderName = null,
}) {
  const category = getNotificationCategory(type);

  checkNotificationPreference(recipientId, category)
    .then((enabled) => {
      if (!enabled) return;

      const pushData = { ...data, body, eventKey: notificationId || undefined };
      sendPushNotification(recipientId, { title, data: pushData });

      return createNotification({
        notificationId,
        recipientId,
        actorId,
        type,
        title,
        body,
        entityType,
        entityId,
        data,
        senderAvatar,
        senderName,
      }).catch((err) => {
        console.warn("Failed to create notification document:", err);
      });
    })
    .catch((err) => {
      console.warn("Failed to create notification:", err);
    });
}

// ============================================================
// GET NOTIFICATIONS (PAGINATED)
// ============================================================

export async function getNotifications(uid, { cursor = null, pageSize = DEFAULT_PAGE_SIZE } = {}) {
  if (!uid) {
    throw createError("User ID is required.", 400);
  }

  const effectiveLimit = Math.min(Math.max(1, pageSize), MAX_PAGE_SIZE);

  let ref = db
    .collection("notifications")
    .where("recipientId", "==", uid)
    .orderBy("createdAt", "desc")
    .orderBy("__name__");

  if (cursor) {
    try {
      const decoded = JSON.parse(
        Buffer.from(cursor, "base64url").toString("utf-8")
      );

      if (typeof decoded.ts === "number" && typeof decoded.id === "string") {
        ref = ref.startAfter(new Date(decoded.ts), decoded.id);
      } else {
        throw createError("Invalid cursor.", 400);
      }
    } catch (err) {
      if (err.statusCode) throw err;
      throw createError("Invalid cursor.", 400);
    }
  }

  ref = ref.limit(effectiveLimit + 1);

  const snapshot = await ref.get();

  const notifications = snapshot.docs.map(serializeNotification);

  const hasMore = notifications.length > effectiveLimit;
  if (hasMore) {
    notifications.pop();
  }

  const lastDoc = snapshot.docs.at(hasMore ? effectiveLimit - 1 : -1);
  let nextCursor = null;
  if (lastDoc && hasMore) {
    const lastData = lastDoc.data();
    const lastTs = serializeTimestamp(lastData.createdAt);
    nextCursor = Buffer.from(
      JSON.stringify({ ts: lastTs, id: lastDoc.id })
    ).toString("base64url");
  }

  return {
    notifications,
    cursor: nextCursor,
    hasMore,
  };
}

// ============================================================
// MARK AS READ
// ============================================================

export async function markNotificationRead(notificationId, uid) {
  if (!notificationId) {
    throw createError("Notification ID is required.", 400);
  }

  if (!uid) {
    throw createError("User ID is required.", 400);
  }

  const ref = db.collection("notifications").doc(notificationId);
  const snap = await ref.get();

  if (!snap.exists) {
    throw createError("Notification not found.", 404);
  }

  const notification = snap.data();

  if (notification.recipientId !== uid) {
    throw createError("You can only mark your own notifications as read.", 403);
  }

  if (notification.read === true) {
    return { alreadyRead: true };
  }

  await ref.update({ read: true });

  return { success: true };
}

// ============================================================
// MARK ALL AS READ
// ============================================================

export async function markAllNotificationsRead(uid) {
  if (!uid) {
    throw createError("User ID is required.", 400);
  }

  let totalUpdated = 0;
  let lastDoc = null;

  // Firestore batches are capped at 500 operations. Loop in pages of
  // MAX_PAGE_SIZE to handle users with any number of unread notifications.
  while (true) {
    let ref = db
      .collection("notifications")
      .where("recipientId", "==", uid)
      .where("read", "==", false)
      .limit(MAX_PAGE_SIZE);

    if (lastDoc) {
      ref = ref.startAfter(lastDoc);
    }

    const snapshot = await ref.get();

    if (snapshot.empty) break;

    const batch = db.batch();
    snapshot.docs.forEach((doc) => {
      batch.update(doc.ref, { read: true });
    });
    await batch.commit();

    totalUpdated += snapshot.docs.length;
    lastDoc = snapshot.docs.at(-1);

    if (snapshot.docs.length < MAX_PAGE_SIZE) break;
  }

  return { updated: totalUpdated };
}
