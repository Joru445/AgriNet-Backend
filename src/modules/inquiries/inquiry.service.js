import { db } from "../../config/firebase.js";
import {
  createNotificationFireAndForget,
  getInquiryNotificationId,
} from "../notifications/notification.service.js";

const INQUIRY_PAGE_SIZE = 50;

function createError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  if (statusCode < 500) {
    error.expose = true;
  }
  return error;
}

function normalizeStatus(status) {
  return status === "resolved" ? "completed" : status;
}

function normalizeQuantity(quantity) {
  const parsed = Number(quantity);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, parsed);
}

function getPersonSnapshot(data, uid) {
  return {
    uid,
    fullname: data.fullname ?? "",
    username: data.username ?? "",
    profilePicture: data.profilePicture ?? "",
    verified: data.verified === true,
  };
}

function getImageUrl(images) {
  const image = images?.[0];
  return typeof image === "string" ? image : (image?.url ?? "");
}

function serializeTimestamp(ts) {
  if (!ts) return null;
  if (typeof ts.toMillis === "function") return ts.toMillis();
  if (ts.seconds != null) return ts.seconds * 1000;
  return null;
}

function serializeInquiry(doc) {
  const data = doc.data();
  return {
    id: doc.id,
    ...data,
    createdAt: serializeTimestamp(data.createdAt),
    acceptedAt: serializeTimestamp(data.acceptedAt),
    ongoingAt: serializeTimestamp(data.ongoingAt),
    completionRequestedAt: serializeTimestamp(data.completionRequestedAt),
    proofSubmittedAt: serializeTimestamp(data.proofSubmittedAt),
    proofRejectedAt: serializeTimestamp(data.proofRejectedAt),
    cancelledAt: serializeTimestamp(data.cancelledAt),
    completedAt: serializeTimestamp(data.completedAt),
    statusUpdatedAt: serializeTimestamp(data.statusUpdatedAt),
  };
}

/*
 * ============================================================
 * GET INQUIRIES
 * ============================================================
 */

export async function getInquiries(uid, role) {
  if (!uid || !role) {
    throw createError("Missing user information.", 400);
  }

  const field = role === "farmer" ? "farmerId" : "consumerId";

  const snapshot = await db
    .collection("inquiries")
    .where(field, "==", uid)
    .orderBy("createdAt", "desc")
    .limit(INQUIRY_PAGE_SIZE)
    .get();

  return snapshot.docs.map(serializeInquiry);
}

/*
 * ============================================================
 * GET INQUIRY BY ID
 * ============================================================
 */

export async function getInquiryById(inquiryId, uid, role) {
  if (!inquiryId || typeof inquiryId !== "string") {
    throw createError("Invalid inquiry ID.", 400);
  }

  const snapshot = await db.collection("inquiries").doc(inquiryId).get();

  if (!snapshot.exists) {
    throw createError("Inquiry not found.", 404);
  }

  const inquiry = snapshot.data();

  const isParticipant =
    (role === "farmer" && inquiry.farmerId === uid) ||
    (role === "consumer" && inquiry.consumerId === uid) ||
    role === "admin";

  if (!isParticipant) {
    throw createError("You do not have access to this inquiry.", 403);
  }

  return serializeInquiry(snapshot);
}

/*
 * ============================================================
 * ACCEPT INQUIRY
 * ============================================================
 *
 * Flow:
 * message.pending → farmer accepts → inquiries/{messageId} created
 *
 * The farmer sends the message data and the backend creates the
 * inquiry document atomically.
 */

export async function acceptInquiry(farmerId, data) {
  if (!farmerId) {
    throw createError("Farmer ID is required.", 400);
  }

  const {
    messageId,
    conversationId,
    productId,
    consumerId,
  } = data;

  if (!messageId || !conversationId || !productId || !consumerId) {
    throw createError("Missing required inquiry data.", 400);
  }

  const inquiryRef = db.collection("inquiries").doc(messageId);
  const messageRef = db.collection("messages").doc(messageId);
  const productRef = db.collection("products").doc(productId);
  const consumerRef = db.collection("users").doc(consumerId);
  const farmerRef = db.collection("farmers").doc(farmerId);
  const conversationRef = db.collection("conversations").doc(conversationId);

  const result = await db.runTransaction(async (transaction) => {
    const [messageSnap, productSnap, consumerSnap, farmerSnap, conversationSnap] =
      await Promise.all([
        transaction.get(messageRef),
        transaction.get(productRef),
        transaction.get(consumerRef),
        transaction.get(farmerRef),
        transaction.get(conversationRef),
      ]);

    if (!messageSnap.exists()) {
      throw createError("The inquiry message no longer exists.", 404);
    }

    if (!productSnap.exists()) {
      throw createError("The product is no longer available.", 404);
    }

    const messageData = messageSnap.data();
    const productData = productSnap.data();

    if (messageData.type !== "product_inquiry") {
      throw createError("This message is not a product inquiry.", 400);
    }

    if (messageData.inquiryStatus !== "pending") {
      throw createError("This inquiry has already been processed.", 409);
    }

    if (productData.farmerId !== farmerId) {
      throw createError("Only this product's farmer can accept the inquiry.", 403);
    }

    if (
      !conversationSnap.exists() ||
      !conversationSnap.data().participants?.includes(farmerId) ||
      !conversationSnap.data().participants?.includes(consumerId)
    ) {
      throw createError("The inquiry conversation is invalid.", 400);
    }

    const quantity = normalizeQuantity(messageData.quantity);

    if (quantity <= 0) {
      throw createError("The inquiry quantity must be greater than zero.", 400);
    }

    if (
      productData.available !== true ||
      !Number.isInteger(productData.stock) ||
      quantity > productData.stock
    ) {
      throw createError("The requested quantity is no longer available.", 400);
    }

    const consumerData = consumerSnap.exists() ? consumerSnap.data() : {};
    const farmerData = farmerSnap.exists() ? farmerSnap.data() : {};

    transaction.set(inquiryRef, {
      conversationId,
      inquiryMessageId: messageId,
      consumerId,
      farmerId,
      productId,
      quantity,
      status: "accepted",
      productSnapshot: {
        name: productData.name ?? "Product",
        price: Number(productData.price ?? 0),
        unit: productData.unit ?? "",
        imageUrl: getImageUrl(productData.images),
      },
      consumerSnapshot: getPersonSnapshot(consumerData, consumerId),
      farmerSnapshot: getPersonSnapshot(farmerData, farmerId),
      createdAt: new Date(),
      acceptedAt: new Date(),
      statusUpdatedAt: new Date(),
      proof: null,
      proofSubmittedAt: null,
      proofRejectedAt: null,
      proofRejectedBy: null,
      completedAt: null,
    });

    transaction.update(messageRef, {
      inquiryStatus: "accepted",
      inquiryId: messageId,
      acceptedAt: new Date(),
    });

    return { inquiryId: messageId };
  });

  // --- Notify consumer that farmer accepted the inquiry ---
  const inquirySnap = await db.collection("inquiries").doc(result.inquiryId).get();
  if (inquirySnap.exists) {
    const inquiry = inquirySnap.data();
    const productName = inquiry.productSnapshot?.name || "the product";
    const farmerName = inquiry.farmerSnapshot?.fullname || "Farmer";

    createNotificationFireAndForget({
      notificationId: getInquiryNotificationId(result.inquiryId, "accepted", inquiry.consumerId),
      recipientId: inquiry.consumerId,
      actorId: farmerId,
      type: "inquiry",
      title: "Inquiry Accepted",
      body: `${farmerName} accepted your inquiry for "${productName}". You can now message them to proceed.`,
      entityType: "inquiry",
      entityId: result.inquiryId,
      data: {
        inquiryId: result.inquiryId,
        eventType: "accepted",
        productId: inquiry.productId,
        productName,
      },
    });
  }

  return result.inquiryId;
}

/*
 * ============================================================
 * STATE TRANSITIONS
 * ============================================================
 *
 * Allowed lifecycle:
 *
 * accepted → ongoing (farmer)
 * ongoing → awaiting_proof (consumer)
 * awaiting_proof → proof_submitted (consumer, via submitProof)
 * proof_submitted → completed (farmer, via confirmProof)
 * proof_submitted → awaiting_proof (farmer, via rejectProof)
 * accepted/ongoing → cancelled (either party)
 */

function assertTransition({ inquiry, currentStatus, targetStatus, uid, role }) {
  const isFarmer = role === "farmer" && inquiry.farmerId === uid;
  const isConsumer = role === "consumer" && inquiry.consumerId === uid;

  if (!isFarmer && !isConsumer) {
    throw createError("You cannot update this inquiry.", 403);
  }

  const isAllowed =
    (isFarmer && currentStatus === "accepted" && targetStatus === "ongoing") ||
    (isConsumer && currentStatus === "ongoing" && targetStatus === "awaiting_proof") ||
    (isFarmer && ["accepted", "ongoing"].includes(currentStatus) && targetStatus === "cancelled") ||
    (isConsumer && ["accepted", "ongoing"].includes(currentStatus) && targetStatus === "cancelled");

  if (!isAllowed) {
    throw createError("This inquiry cannot make that status change.", 400);
  }
}

export async function startTransaction(inquiryId, uid) {
  if (!inquiryId || !uid) {
    throw createError("Missing inquiry information.", 400);
  }

  const inquiryRef = db.collection("inquiries").doc(inquiryId);

  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(inquiryRef);

    if (!snapshot.exists()) {
      throw createError("Inquiry not found.", 404);
    }

    const inquiry = snapshot.data();
    const currentStatus = normalizeStatus(inquiry.status);

    assertTransition({ inquiry, currentStatus, targetStatus: "ongoing", uid, role: "farmer" });

    transaction.update(inquiryRef, {
      status: "ongoing",
      ongoingAt: new Date(),
      statusUpdatedAt: new Date(),
    });
  });

  // --- Notify consumer that transaction started ---
  const inquirySnap = await db.collection("inquiries").doc(inquiryId).get();
  if (inquirySnap.exists) {
    const inquiry = inquirySnap.data();
    const productName = inquiry.productSnapshot?.name || "the product";
    const farmerName = inquiry.farmerSnapshot?.fullname || "Farmer";

    createNotificationFireAndForget({
      notificationId: getInquiryNotificationId(inquiryId, "ongoing", inquiry.consumerId),
      recipientId: inquiry.consumerId,
      actorId: uid,
      type: "inquiry",
      title: "Transaction Started",
      body: `${farmerName} started the transaction for "${productName}". Please coordinate delivery.`,
      entityType: "inquiry",
      entityId: inquiryId,
      data: {
        inquiryId,
        eventType: "ongoing",
        productId: inquiry.productId,
        productName,
      },
    });
  }
}

export async function requestCompletion(inquiryId, uid) {
  if (!inquiryId || !uid) {
    throw createError("Missing inquiry information.", 400);
  }

  const inquiryRef = db.collection("inquiries").doc(inquiryId);

  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(inquiryRef);

    if (!snapshot.exists()) {
      throw createError("Inquiry not found.", 404);
    }

    const inquiry = snapshot.data();
    const currentStatus = normalizeStatus(inquiry.status);

    assertTransition({ inquiry, currentStatus, targetStatus: "awaiting_proof", uid, role: "consumer" });

    transaction.update(inquiryRef, {
      status: "awaiting_proof",
      completionRequestedAt: new Date(),
      completionRequestedBy: uid,
      statusUpdatedAt: new Date(),
    });
  });

  // --- Notify farmer that proof is required ---
  const inquirySnap = await db.collection("inquiries").doc(inquiryId).get();
  if (inquirySnap.exists) {
    const inquiry = inquirySnap.data();
    const productName = inquiry.productSnapshot?.name || "the product";
    const consumerName = inquiry.consumerSnapshot?.fullname || "Consumer";

    createNotificationFireAndForget({
      notificationId: getInquiryNotificationId(inquiryId, "awaiting_proof", inquiry.farmerId),
      recipientId: inquiry.farmerId,
      actorId: uid,
      type: "inquiry",
      title: "Proof Required",
      body: `${consumerName} requested completion for "${productName}". Please upload transaction proof.`,
      entityType: "inquiry",
      entityId: inquiryId,
      data: {
        inquiryId,
        eventType: "awaiting_proof",
        productId: inquiry.productId,
        productName,
      },
    });
  }
}

export async function submitProof(inquiryId, uid, proof) {
  if (!inquiryId || !uid) {
    throw createError("Missing inquiry information.", 400);
  }

  if (!proof || typeof proof !== "object") {
    throw createError("Proof data is required.", 400);
  }

  const proofUrl = typeof proof.url === "string" ? proof.url.trim() : "";
  const proofPublicId = typeof proof.publicId === "string" ? proof.publicId.trim() : "";

  if (!proofUrl) {
    throw createError("A proof image is required.", 400);
  }

  const inquiryRef = db.collection("inquiries").doc(inquiryId);

  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(inquiryRef);

    if (!snapshot.exists) {
      throw createError("Inquiry not found.", 404);
    }

    const inquiry = snapshot.data();

    if (inquiry.consumerId !== uid) {
      throw createError("Only the consumer can submit transaction proof.", 403);
    }

    if (normalizeStatus(inquiry.status) !== "awaiting_proof") {
      throw createError("This inquiry is not waiting for transaction proof.", 400);
    }

    transaction.update(inquiryRef, {
      status: "proof_submitted",
      proof: {
        url: proofUrl,
        publicId: proofPublicId,
      },
      proofSubmittedAt: new Date(),
      proofRejectedAt: null,
      proofRejectedBy: null,
      statusUpdatedAt: new Date(),
    });
  });

  // --- Notify farmer that proof was submitted ---
  const inquirySnap = await db.collection("inquiries").doc(inquiryId).get();
  if (inquirySnap.exists) {
    const inquiry = inquirySnap.data();
    const productName = inquiry.productSnapshot?.name || "the product";
    const consumerName = inquiry.consumerSnapshot?.fullname || "Consumer";

    createNotificationFireAndForget({
      notificationId: getInquiryNotificationId(inquiryId, "proof_submitted", inquiry.farmerId),
      recipientId: inquiry.farmerId,
      actorId: uid,
      type: "inquiry",
      title: "Proof Submitted",
      body: `${consumerName} submitted transaction proof for "${productName}". Please review and confirm.`,
      entityType: "inquiry",
      entityId: inquiryId,
      data: {
        inquiryId,
        eventType: "proof_submitted",
        productId: inquiry.productId,
        productName,
      },
    });
  }
}

export async function confirmProof(inquiryId, uid) {
  if (!inquiryId || !uid) {
    throw createError("Missing inquiry information.", 400);
  }

  const inquiryRef = db.collection("inquiries").doc(inquiryId);

  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(inquiryRef);

    if (!snapshot.exists()) {
      throw createError("Inquiry not found.", 404);
    }

    const inquiry = snapshot.data();

    if (inquiry.farmerId !== uid) {
      throw createError("Only the farmer can confirm the transaction.", 403);
    }

    if (normalizeStatus(inquiry.status) !== "proof_submitted") {
      throw createError("There is no submitted proof to confirm.", 400);
    }

    if (!inquiry.proof?.url) {
      throw createError("Transaction proof is missing.", 400);
    }

    const productId = inquiry.productId;
    if (!productId) {
      throw createError("Transaction is missing a product reference.", 400);
    }

    const quantity = normalizeQuantity(inquiry.quantity);
    if (quantity <= 0) {
      throw createError("Transaction quantity is missing or invalid.", 400);
    }

    const productRef = db.collection("products").doc(productId);
    const productSnap = await transaction.get(productRef);

    if (!productSnap.exists()) {
      throw createError("The product associated with this transaction no longer exists.", 404);
    }

    const productData = productSnap.data();

    if (!Number.isInteger(productData.stock) || productData.stock < quantity) {
      throw createError(`Insufficient stock. Only ${productData.stock ?? 0} units remaining.`, 400);
    }

    const newStock = productData.stock - quantity;

    transaction.update(productRef, {
      stock: newStock,
      available: newStock > 0,
    });

    transaction.update(inquiryRef, {
      status: "completed",
      completedAt: new Date(),
      completedBy: uid,
      statusUpdatedAt: new Date(),
    });
  });

  // --- Notify consumer that transaction was completed ---
  const inquirySnap = await db.collection("inquiries").doc(inquiryId).get();
  if (inquirySnap.exists) {
    const inquiry = inquirySnap.data();
    const productName = inquiry.productSnapshot?.name || "the product";
    const farmerName = inquiry.farmerSnapshot?.fullname || "Farmer";

    createNotificationFireAndForget({
      notificationId: getInquiryNotificationId(inquiryId, "completed", inquiry.consumerId),
      recipientId: inquiry.consumerId,
      actorId: uid,
      type: "inquiry",
      title: "Transaction Completed",
      body: `${farmerName} confirmed the transaction for "${productName}". You can now leave a review.`,
      entityType: "inquiry",
      entityId: inquiryId,
      data: {
        inquiryId,
        eventType: "completed",
        productId: inquiry.productId,
        productName,
      },
    });
  }
}

export async function rejectProof(inquiryId, uid) {
  if (!inquiryId || !uid) {
    throw createError("Missing inquiry information.", 400);
  }

  const inquiryRef = db.collection("inquiries").doc(inquiryId);

  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(inquiryRef);

    if (!snapshot.exists()) {
      throw createError("Inquiry not found.", 404);
    }

    const inquiry = snapshot.data();

    if (inquiry.farmerId !== uid) {
      throw createError("Only the farmer can reject transaction proof.", 403);
    }

    if (normalizeStatus(inquiry.status) !== "proof_submitted") {
      throw createError("There is no submitted proof to reject.", 400);
    }

    transaction.update(inquiryRef, {
      status: "awaiting_proof",
      proofRejectedAt: new Date(),
      proofRejectedBy: uid,
      statusUpdatedAt: new Date(),
    });
  });

  // --- Notify consumer that proof was rejected ---
  const inquirySnap = await db.collection("inquiries").doc(inquiryId).get();
  if (inquirySnap.exists) {
    const inquiry = inquirySnap.data();
    const productName = inquiry.productSnapshot?.name || "the product";
    const farmerName = inquiry.farmerSnapshot?.fullname || "Farmer";

    createNotificationFireAndForget({
      notificationId: getInquiryNotificationId(inquiryId, "proof_rejected", inquiry.consumerId),
      recipientId: inquiry.consumerId,
      actorId: uid,
      type: "inquiry",
      title: "Proof Rejected",
      body: `${farmerName} rejected the transaction proof for "${productName}". Please upload a new proof.`,
      entityType: "inquiry",
      entityId: inquiryId,
      data: {
        inquiryId,
        eventType: "proof_rejected",
        productId: inquiry.productId,
        productName,
      },
    });
  }
}

export async function cancelInquiry(inquiryId, uid, role) {
  if (!inquiryId || !uid || !role) {
    throw createError("Missing inquiry information.", 400);
  }

  const inquiryRef = db.collection("inquiries").doc(inquiryId);

  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(inquiryRef);

    if (!snapshot.exists()) {
      throw createError("Inquiry not found.", 404);
    }

    const inquiry = snapshot.data();
    const currentStatus = normalizeStatus(inquiry.status);

    assertTransition({ inquiry, currentStatus, targetStatus: "cancelled", uid, role });

    transaction.update(inquiryRef, {
      status: "cancelled",
      cancelledAt: new Date(),
      cancelledBy: uid,
      statusUpdatedAt: new Date(),
    });
  });

  // --- Notify the other party that the inquiry was cancelled ---
  const inquirySnap = await db.collection("inquiries").doc(inquiryId).get();
  if (inquirySnap.exists) {
    const inquiry = inquirySnap.data();
    const recipientId = uid === inquiry.farmerId ? inquiry.consumerId : inquiry.farmerId;
    const productName = inquiry.productSnapshot?.name || "the product";

    const actorName =
      uid === inquiry.farmerId
        ? (inquiry.farmerSnapshot?.fullname || "Farmer")
        : (inquiry.consumerSnapshot?.fullname || "Consumer");

    createNotificationFireAndForget({
      notificationId: getInquiryNotificationId(inquiryId, "cancelled", recipientId),
      recipientId,
      actorId: uid,
      type: "inquiry",
      title: "Transaction Cancelled",
      body: `${actorName} cancelled the transaction for "${productName}".`,
      entityType: "inquiry",
      entityId: inquiryId,
      data: {
        inquiryId,
        eventType: "cancelled",
        productId: inquiry.productId,
        productName,
      },
    });
  }
}
