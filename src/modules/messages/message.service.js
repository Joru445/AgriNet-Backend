import { db, adminAuth } from "../../config/firebase.js";
import { FieldValue } from "firebase-admin/firestore";
import { sendNotificationPushOnly } from "../notifications/notification.service.js";

const MAX_PAGE_SIZE = 50;
const DEFAULT_PAGE_SIZE = 40;
const MAX_TEXT_LENGTH = 5000;
const ENCRYPTION_VERSION = 1;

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
 *
 * E2E ENCRYPTION:
 * Accepts either plaintext `text` (legacy) or `ciphertext`+`iv`+`encryptionVersion`.
 * The backend NEVER decrypts message content.
 * For encrypted messages, lastMessage uses a generic indicator.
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
    replyToSnapshot = null,
    // E2E encryption fields
    ciphertext = null,
    iv = null,
    encryptionVersion = null,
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

  // --- Validate encrypted message structure ---
  const isEncrypted = Boolean(ciphertext && iv && encryptionVersion);

  if (isEncrypted) {
    // Encrypted message: validate cipher fields
    if (typeof ciphertext !== "string" || ciphertext.length === 0) {
      throw createError("Invalid ciphertext.", 400);
    }
    if (typeof iv !== "string" || iv.length === 0) {
      throw createError("Invalid IV.", 400);
    }
    if (encryptionVersion !== ENCRYPTION_VERSION) {
      throw createError(`Unsupported encryption version ${encryptionVersion}.`, 400);
    }
  } else {
    // Legacy plaintext message: validate text content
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
    read: false,
    createdAt: FieldValue.serverTimestamp(),
  };

  // E2E: store ciphertext or plaintext (legacy)
  if (isEncrypted) {
    messageData.ciphertext = ciphertext;
    messageData.iv = iv;
    messageData.encryptionVersion = encryptionVersion;
  } else {
    messageData.text = text || "";
  }

  if (imageUrl) messageData.imageUrl = imageUrl;
  if (imageId) messageData.imageId = imageId;
  if (productId) messageData.productId = productId;
  if (quantity != null && quantity !== "") messageData.quantity = quantity;
  if (inquiryStatus) messageData.inquiryStatus = inquiryStatus;
  if (replyTo) messageData.replyTo = replyTo;

  // E2E: do not store plaintext replyToSnapshot
  // The replyTo messageId is sufficient; client resolves the quoted content locally.

  // --- Build conversation update ---
  // For encrypted messages, never store plaintext in lastMessage
  let lastMessageText;
  if (isEncrypted) {
    if (messageType === "image") {
      lastMessageText = "\uD83D\uDCF7 \u25C8 Encrypted image";
    } else if (messageType === "product_inquiry") {
      lastMessageText = "\uD83D\uDCEC \u25C8 Encrypted inquiry";
    } else {
      lastMessageText = "\uD83D\uDD12 \u25C8 Encrypted message";
    }
  } else {
    lastMessageText =
      messageType === "image"
        ? text
          ? `\u{1F4F7} ${text}`
          : "\u{1F4F7} Sent a photo"
        : text || "Sent a message";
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
  if (recipientId && recipientId !== uid) {
    // Look up sender display name for personalized notification
    let senderName = "Someone";
    try {
      const senderDoc = await db.collection("users").doc(uid).get();
      if (senderDoc.exists) {
        senderName = senderDoc.data().fullname || senderDoc.data().username || "Someone";
      }
    } catch {
      // Ignore lookup errors — use fallback name
    }

    // E2E: never include plaintext in push notification body
    let notifBody;
    if (isEncrypted) {
      notifBody = "New message";
    } else if (messageType === "image") {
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
