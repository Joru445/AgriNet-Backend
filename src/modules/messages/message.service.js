import { db } from "../../config/firebase.js";
import { FieldValue } from "firebase-admin/firestore";
import { sendNotificationPushOnly } from "../notifications/notification.service.js";

const MAX_PAGE_SIZE = 50;
const DEFAULT_PAGE_SIZE = 40;
const MAX_TEXT_LENGTH = 5000;

function createError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  if (statusCode < 500) {
    error.expose = true;
  }
  return error;
}

function encodeCursor(createdAtMs, docId) {
  const payload = JSON.stringify({ c: createdAtMs, d: docId });
  return Buffer.from(payload, "utf-8").toString("base64url");
}

function decodeCursor(cursor) {
  if (!cursor || typeof cursor !== "string") return null;

  try {
    const json = Buffer.from(cursor, "base64url").toString("utf-8");
    const parsed = JSON.parse(json);

    if (typeof parsed.c !== "number" || typeof parsed.d !== "string") {
      return null;
    }

    if (!Number.isFinite(parsed.c) || parsed.c < 0) {
      return null;
    }

    return { createdAtMs: parsed.c, docId: parsed.d };
  } catch {
    return null;
  }
}

function serializeTimestamp(ts) {
  if (!ts) return null;
  if (typeof ts.toMillis === "function") return ts.toMillis();
  if (ts.seconds != null) return ts.seconds * 1000;
  return null;
}

function serializeMessage(doc) {
  const data = doc.data();
  return {
    id: doc.id,
    ...data,
    createdAt: serializeTimestamp(data.createdAt),
  };
}

/*
 * ============================================================
 * SEND MESSAGE
 * ============================================================
 *
 * Derives senderId from the authenticated user.
 * Validates conversation participation.
 * Atomically writes the message and updates conversation metadata.
 * Creates an idempotent notification for the recipient.
 */

export async function sendMessage(uid, data) {
  if (!uid || typeof uid !== "string") {
    throw createError("Invalid user ID.", 400);
  }

  const {
    conversationId,
    text = "",
    type = "text",
    imageUrl = null,
    imageId = null,
    productId = null,
    quantity = null,
    inquiryStatus = null,
    replyTo = null,
  } = data;

  if (!conversationId || typeof conversationId !== "string") {
    throw createError("Conversation ID is required.", 400);
  }

  // --- Validate message type ---
  const allowedTypes = ["text", "image", "product_inquiry"];
  const messageType = type || "text";

  if (!allowedTypes.includes(messageType)) {
    throw createError(`Invalid message type "${messageType}".`, 400);
  }

  if (messageType === "text") {
    if (typeof text !== "string") {
      throw createError("Message text must be a string.", 400);
    }

    if (text.trim().length === 0) {
      throw createError("Message text cannot be empty.", 400);
    }

    if (text.length > MAX_TEXT_LENGTH) {
      throw createError(
        `Message text cannot exceed ${MAX_TEXT_LENGTH} characters.`,
        400,
      );
    }
  }

  if (messageType === "image") {
    if (!imageUrl || typeof imageUrl !== "string") {
      throw createError("Image URL is required for image messages.", 400);
    }
  }

  if (messageType === "product_inquiry") {
    if (!productId || typeof productId !== "string") {
      throw createError("Product ID is required for inquiry messages.", 400);
    }

    const parsedQuantity = Number(quantity);
    if (!Number.isInteger(parsedQuantity) || parsedQuantity < 1) {
      throw createError(
        "A valid quantity (positive integer) is required for inquiry messages.",
        400,
      );
    }
  }

  // --- Validate replyTo if provided ---
  if (replyTo) {
    if (typeof replyTo !== "string") {
      throw createError("replyTo must be a message ID string.", 400);
    }

    const replyToDoc = await db.collection("messages").doc(replyTo).get();

    if (!replyToDoc.exists) {
      throw createError("Referenced reply message not found.", 404);
    }

    if (replyToDoc.data().conversationId !== conversationId) {
      throw createError(
        "Cannot reply to a message from a different conversation.",
        400,
      );
    }
  }

  // --- Verify conversation and participant ---
  const conversationRef = db.collection("conversations").doc(conversationId);
  const conversationSnap = await conversationRef.get();

  if (!conversationSnap.exists) {
    throw createError("Conversation not found.", 404);
  }

  const conversation = conversationSnap.data();

  if (!conversation.participants?.includes(uid)) {
    throw createError("You are not a participant in this conversation.", 403);
  }

  // --- Determine recipient ---
  const recipientId = conversation.participants.find((id) => id !== uid);

  if (!recipientId) {
    throw createError("Unable to determine message recipient.", 400);
  }

  // --- Build message data with server-controlled fields ---
  const messageData = {
    conversationId,
    senderId: uid,
    type: messageType,
    text: text || "",
    read: false,
    createdAt: FieldValue.serverTimestamp(),
  };

  if (imageUrl) messageData.imageUrl = imageUrl;
  if (imageId) messageData.imageId = imageId;
  if (productId) messageData.productId = productId;
  if (quantity != null && quantity !== "") messageData.quantity = quantity;
  if (inquiryStatus) messageData.inquiryStatus = inquiryStatus;
  if (replyTo) messageData.replyTo = replyTo;

  // --- Build conversation update ---
  let lastMessageText;
  if (messageType === "image") {
    lastMessageText = text ? `\u{1F4F7} ${text}` : "\u{1F4F7} Sent a photo";
  } else {
    lastMessageText = text || "Sent a message";
  }

  // --- Atomic write: message + conversation update ---
  const batch = db.batch();

  const messageRef = db.collection("messages").doc();
  batch.set(messageRef, messageData);

  batch.update(conversationRef, {
    lastMessage: lastMessageText,
    lastMessageSender: uid,
    lastMessageAt: FieldValue.serverTimestamp(),
    [`unreadCount.${recipientId}`]: FieldValue.increment(1),
  });

  await batch.commit();

  // --- Send push notification (best-effort, no Firestore document) ---
  //
  // DESIGN: Message notifications are FCM-only, NOT persisted to Firestore.
  // The conversation is the source of truth for messages. Persisting every
  // message notification would cause write amplification with no benefit —
  // the conversation list already shows unread counts and last message preview.
  // See sendNotificationPushOnly() in notification.service.js for details.
  if (recipientId && recipientId !== uid) {
    // Look up sender identity for personalized notification
    let senderName = "Someone";
    let senderAvatar = null;
    try {
      const senderDoc = await db.collection("users").doc(uid).get();
      if (senderDoc.exists) {
        const senderData = senderDoc.data();
        senderName = senderData.fullname || senderData.username || "Someone";
        senderAvatar = senderData.profilePicture || senderData.avatar || null;
      }
    } catch {
      // Ignore lookup errors — use fallback name
    }

    let notifBody;
    if (messageType === "image") {
      notifBody = text ? `${text}` : "Sent a photo";
    } else if (messageType === "product_inquiry") {
      notifBody = text || "Sent a product inquiry";
    } else {
      notifBody = text || "Sent a message";
    }

    // Truncate long messages for push notification display
    const MAX_NOTIF_BODY = 100;
    if (notifBody.length > MAX_NOTIF_BODY) {
      notifBody = notifBody.slice(0, MAX_NOTIF_BODY) + "...";
    }

    sendNotificationPushOnly({
      recipientId,
      type: "message",
      title: senderName,
      body: notifBody,
      data: {
        messageId: messageRef.id,
        conversationId,
        senderAvatar: senderAvatar || undefined,
      },
    });
  }

  return {
    id: messageRef.id,
    ...messageData,
    createdAt: Date.now(),
  };
}

/*
 * ============================================================
 * GET MESSAGES (paginated, one-time)
 * ============================================================
 *
 * Returns messages in descending order (newest first) for cursor-based
 * pagination. The frontend reverses the array for UI display.
 */

export async function getMessages(conversationId, uid, { cursor = null, pageSize = DEFAULT_PAGE_SIZE } = {}) {
  if (!conversationId || typeof conversationId !== "string") {
    throw createError("Invalid conversation ID.", 400);
  }

  if (!uid || typeof uid !== "string") {
    throw createError("Invalid user ID.", 400);
  }

  // --- Verify participant ---
  const conversationSnap = await db
    .collection("conversations")
    .doc(conversationId)
    .get();

  if (!conversationSnap.exists) {
    throw createError("Conversation not found.", 404);
  }

  if (!conversationSnap.data().participants?.includes(uid)) {
    throw createError("You are not a participant in this conversation.", 403);
  }

  // --- Validate cursor ---
  const decoded = cursor ? decodeCursor(cursor) : null;

  if (cursor && !decoded) {
    throw createError("Invalid cursor.", 400);
  }

  const effectiveLimit = Math.min(Math.max(1, pageSize), MAX_PAGE_SIZE);

  // --- Query ---
  let ref = db
    .collection("messages")
    .where("conversationId", "==", conversationId)
    .orderBy("createdAt", "desc")
    .orderBy("__name__");

  if (decoded) {
    const cursorDate = new Date(decoded.createdAtMs);
    ref = ref.startAfter(cursorDate, decoded.docId);
  }

  ref = ref.limit(effectiveLimit);

  const snapshot = await ref.get();

  const messages = snapshot.docs.map(serializeMessage);

  const lastDoc = snapshot.docs.at(-1);
  let nextCursor = null;
  if (lastDoc && snapshot.docs.length === effectiveLimit) {
    const lastData = lastDoc.data();
    const lastCreatedAtMs = serializeTimestamp(lastData.createdAt);
    nextCursor = encodeCursor(lastCreatedAtMs, lastDoc.id);
  }

  return {
    messages,
    cursor: nextCursor,
    hasMore: snapshot.docs.length === effectiveLimit,
  };
}
