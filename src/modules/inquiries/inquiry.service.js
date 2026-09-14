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
    reservedAt: serializeTimestamp(data.reservedAt),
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

export async function getInquiries(uid, role, { cursor = null, limit: pageSize = INQUIRY_PAGE_SIZE } = {}) {
  if (!uid || !role) {
    throw createError("Missing user information.", 400);
  }

  pageSize = Math.min(Math.max(Math.floor(pageSize), 1), INQUIRY_PAGE_SIZE);

  const field = role === "farmer" ? "farmerId" : "consumerId";

  let query = db
    .collection("inquiries")
    .where(field, "==", uid)
    .orderBy("createdAt", "desc")
    .orderBy("__name__", "asc")
    .limit(pageSize + 1);

  if (cursor) {
    const cursorDoc = await db.collection("inquiries").doc(cursor).get();
    if (cursorDoc.exists) {
      const cursorData = cursorDoc.data();
      query = query.startAfter(cursorData.createdAt, cursorDoc.id);
    }
  }

  const snapshot = await query.get();

  const hasMore = snapshot.docs.length > pageSize;
  const docs = snapshot.docs.slice(0, pageSize);
  const nextCursor = hasMore ? docs[docs.length - 1].id : null;

  const items = docs.map(serializeInquiry);

  return { items, cursor: nextCursor, hasMore };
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

    if (!messageSnap.exists) {
      throw createError("The inquiry message no longer exists.", 404);
    }

    if (!productSnap.exists) {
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
      !conversationSnap.exists ||
      !conversationSnap.data().participants?.includes(farmerId) ||
      !conversationSnap.data().participants?.includes(consumerId)
    ) {
      throw createError("The inquiry conversation is invalid.", 400);
    }

    const quantity = normalizeQuantity(messageData.quantity);

    if (quantity <= 0) {
      throw createError("The inquiry quantity must be greater than zero.", 400);
    }

    // --- Determine selling mode (missing = "available") ---
    const sellingMode = productData.sellingMode === "preorder" ? "preorder" : "available";

    if (sellingMode === "preorder") {
      // Pre-order validation: check deadline, limit, and reserve atomically
      const now = new Date();
      const deadline = productData.preOrderDeadline?.toDate?.() ?? productData.preOrderDeadline;
      if (deadline && now > deadline) {
        throw createError("The pre-order deadline has passed.", 400);
      }

      const preOrderLimit = Number(productData.preOrderLimit ?? 0);
      const reservedQuantity = Number(productData.reservedQuantity ?? 0);

      if (!Number.isInteger(preOrderLimit) || preOrderLimit <= 0) {
        throw createError("This pre-order product has an invalid limit.", 400);
      }

      const remaining = preOrderLimit - reservedQuantity;
      if (remaining <= 0) {
        throw createError("This pre-order product has reached its reservation limit.", 400);
      }

      if (quantity > remaining) {
        throw createError(
          `Only ${remaining} units can be reserved. You requested ${quantity}.`,
          400,
        );
      }

      // Reserve quantity atomically
      const productRef = db.collection("products").doc(productId);
      transaction.update(productRef, {
        reservedQuantity: reservedQuantity + quantity,
        updatedAt: new Date(),
      });
    } else {
      // Normal product: check stock
      if (
        productData.available !== true ||
        !Number.isInteger(productData.stock) ||
        quantity > productData.stock
      ) {
        throw createError("The requested quantity is no longer available.", 400);
      }
    }

    const consumerData = consumerSnap.exists ? consumerSnap.data() : {};
    const farmerData = farmerSnap.exists ? farmerSnap.data() : {};

    transaction.set(inquiryRef, {
      conversationId,
      inquiryMessageId: messageId,
      consumerId,
      farmerId,
      productId,
      quantity,
      status: sellingMode === "preorder" ? "reserved" : "accepted",
      type: sellingMode === "preorder" ? "preorder" : "standard",
      productSnapshot: {
        name: productData.name ?? "Product",
        price: Number(productData.price ?? 0),
        unit: productData.unit ?? "",
        imageUrl: getImageUrl(productData.images),
      },
      consumerSnapshot: getPersonSnapshot(consumerData, consumerId),
      farmerSnapshot: getPersonSnapshot(farmerData, farmerId),
      createdAt: new Date(),
      acceptedAt: sellingMode === "preorder" ? null : new Date(),
      reservedAt: sellingMode === "preorder" ? new Date() : null,
      statusUpdatedAt: new Date(),
      proof: null,
      proofSubmittedAt: null,
      proofRejectedAt: null,
      proofRejectedBy: null,
      completedAt: null,
    });

    transaction.update(messageRef, {
      inquiryStatus: sellingMode === "preorder" ? "reserved" : "accepted",
      inquiryId: messageId,
      acceptedAt: new Date(),
    });

    return {
      inquiryId: messageId,
      productName: productData.name ?? "Product",
      farmerName: farmerData.fullname || "Farmer",
      type: sellingMode === "preorder" ? "preorder" : "standard",
      productId,
    };
  }).catch((err) => {
    if (err.statusCode) throw err;
    throw createError("Transaction failed. Please try again.", 500);
  });

  // --- Notify consumer that farmer accepted the inquiry ---
  const isPreOrder = result.type === "preorder";
  createNotificationFireAndForget({
    notificationId: getInquiryNotificationId(result.inquiryId, "accepted", consumerId),
    recipientId: consumerId,
    actorId: farmerId,
    type: "inquiry",
    title: isPreOrder ? "Pre-order Reserved" : "Inquiry Accepted",
    body: isPreOrder
      ? `${result.farmerName} reserved your pre-order for "${result.productName}". You will be notified when the product becomes available.`
      : `${result.farmerName} accepted your inquiry for "${result.productName}". You can now message them to proceed.`,
    entityType: "inquiry",
    entityId: result.inquiryId,
    data: {
      inquiryId: result.inquiryId,
      eventType: "accepted",
      productId,
      productName: result.productName,
      type: result.type,
    },
  });

  return result.inquiryId;
}

/*
 * ============================================================
 * STATE TRANSITIONS
 * ============================================================
 *
 * Allowed lifecycle:
 *
 * Standard products:
 *   accepted → ongoing (farmer)
 *   ongoing → awaiting_proof (consumer)
 *   awaiting_proof → proof_submitted (consumer, via submitProof)
 *   proof_submitted → completed (farmer, via confirmProof)
 *   proof_submitted → awaiting_proof (farmer, via rejectProof)
 *   accepted/ongoing → cancelled (either party)
 *
 * Pre-order products:
 *   reserved → ongoing (consumer, when product becomes available)
 *   reserved → cancelled (either party)
 *   ongoing → awaiting_proof (consumer)
 *   (then same as standard from awaiting_proof onward)
 */

function assertTransition({ inquiry, currentStatus, targetStatus, uid, role }) {
  const isFarmer = role === "farmer" && inquiry.farmerId === uid;
  const isConsumer = role === "consumer" && inquiry.consumerId === uid;

  if (!isFarmer && !isConsumer) {
    throw createError("You cannot update this inquiry.", 403);
  }

  const isPreorder = inquiry.type === "preorder";

  const isAllowed =
    // Standard: farmer starts transaction
    (!isPreorder && isFarmer && currentStatus === "accepted" && targetStatus === "ongoing") ||
    // Pre-order: consumer starts transaction when product is available
    (isPreorder && isConsumer && currentStatus === "reserved" && targetStatus === "ongoing") ||
    // Consumer requests completion
    (isConsumer && currentStatus === "ongoing" && targetStatus === "awaiting_proof") ||
    // Cancellation from accepted (standard), reserved (preorder), or ongoing
    (isFarmer && ["accepted", "reserved", "ongoing"].includes(currentStatus) && targetStatus === "cancelled") ||
    (isConsumer && ["accepted", "reserved", "ongoing"].includes(currentStatus) && targetStatus === "cancelled");

  if (!isAllowed) {
    throw createError("This inquiry cannot make that status change.", 400);
  }
}

export async function startTransaction(inquiryId, uid, role) {
  if (!inquiryId || !uid) {
    throw createError("Missing inquiry information.", 400);
  }

  const inquiryRef = db.collection("inquiries").doc(inquiryId);

  const inquiryData = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(inquiryRef);

    if (!snapshot.exists) {
      throw createError("Inquiry not found.", 404);
    }

    const inquiry = snapshot.data();
    const currentStatus = normalizeStatus(inquiry.status);

    assertTransition({ inquiry, currentStatus, targetStatus: "ongoing", uid, role });

    // For pre-orders: verify the product is now available
    if (inquiry.type === "preorder" && currentStatus === "reserved") {
      const productRef = db.collection("products").doc(inquiry.productId);
      const productSnap = await transaction.get(productRef);

      if (!productSnap.exists) {
        throw createError("The product no longer exists.", 404);
      }

      const productData = productSnap.data();
      if (productData.sellingMode !== "available") {
        throw createError("The product is not yet available for transaction.", 400);
      }
    }

    transaction.update(inquiryRef, {
      status: "ongoing",
      ongoingAt: new Date(),
      statusUpdatedAt: new Date(),
    });

    return {
      consumerId: inquiry.consumerId,
      farmerId: inquiry.farmerId,
      productName: inquiry.productSnapshot?.name || "the product",
      farmerName: inquiry.farmerSnapshot?.fullname || "Farmer",
      consumerName: inquiry.consumerSnapshot?.fullname || "Consumer",
      productId: inquiry.productId,
      type: inquiry.type || "standard",
    };
  });

  // --- Notify the other party that transaction started ---
  const isPreorder = inquiryData.type === "preorder";
  const recipientId = isPreorder ? inquiryData.farmerId : inquiryData.consumerId;

  createNotificationFireAndForget({
    notificationId: getInquiryNotificationId(inquiryId, "ongoing", recipientId),
    recipientId,
    actorId: uid,
    type: "inquiry",
    title: "Transaction Started",
    body: isPreorder
      ? `${inquiryData.consumerName} started the transaction for "${inquiryData.productName}". Please coordinate delivery.`
      : `${inquiryData.farmerName} started the transaction for "${inquiryData.productName}". Please coordinate delivery.`,
    entityType: "inquiry",
    entityId: inquiryId,
    data: {
      inquiryId,
      eventType: "ongoing",
      productId: inquiryData.productId,
      productName: inquiryData.productName,
    },
  });
}

export async function requestCompletion(inquiryId, uid) {
  if (!inquiryId || !uid) {
    throw createError("Missing inquiry information.", 400);
  }

  const inquiryRef = db.collection("inquiries").doc(inquiryId);

  const inquiryData = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(inquiryRef);

    if (!snapshot.exists) {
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

    return {
      farmerId: inquiry.farmerId,
      productName: inquiry.productSnapshot?.name || "the product",
      consumerName: inquiry.consumerSnapshot?.fullname || "Consumer",
      productId: inquiry.productId,
    };
  });

  // --- Notify farmer that proof is required ---
  createNotificationFireAndForget({
    notificationId: getInquiryNotificationId(inquiryId, "awaiting_proof", inquiryData.farmerId),
    recipientId: inquiryData.farmerId,
    actorId: uid,
    type: "inquiry",
    title: "Proof Required",
    body: `${inquiryData.consumerName} requested completion for "${inquiryData.productName}". Please upload transaction proof.`,
    entityType: "inquiry",
    entityId: inquiryId,
    data: {
      inquiryId,
      eventType: "awaiting_proof",
      productId: inquiryData.productId,
      productName: inquiryData.productName,
    },
  });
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

  const inquiryData = await db.runTransaction(async (transaction) => {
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

    return {
      farmerId: inquiry.farmerId,
      productName: inquiry.productSnapshot?.name || "the product",
      consumerName: inquiry.consumerSnapshot?.fullname || "Consumer",
      productId: inquiry.productId,
    };
  });

  // --- Notify farmer that proof was submitted ---
  createNotificationFireAndForget({
    notificationId: getInquiryNotificationId(inquiryId, "proof_submitted", inquiryData.farmerId),
    recipientId: inquiryData.farmerId,
    actorId: uid,
    type: "inquiry",
    title: "Proof Submitted",
    body: `${inquiryData.consumerName} submitted transaction proof for "${inquiryData.productName}". Please review and confirm.`,
    entityType: "inquiry",
    entityId: inquiryId,
    data: {
      inquiryId,
      eventType: "proof_submitted",
      productId: inquiryData.productId,
      productName: inquiryData.productName,
    },
  });
}

export async function confirmProof(inquiryId, uid) {
  if (!inquiryId || !uid) {
    throw createError("Missing inquiry information.", 400);
  }

  const inquiryRef = db.collection("inquiries").doc(inquiryId);

  const inquiryData = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(inquiryRef);

    if (!snapshot.exists) {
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

    /*
     * Pre-order inventory was committed at reservation time (reservedQuantity)
     * and folded into the sellable stock when the farmer marked the product
     * available, so completing a pre-order must not deduct stock again.
     * Standard products deduct stock at completion.
     */
    if (inquiry.type !== "preorder") {
      const productRef = db.collection("products").doc(productId);
      const productSnap = await transaction.get(productRef);

      if (!productSnap.exists) {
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
    }

    transaction.update(inquiryRef, {
      status: "completed",
      completedAt: new Date(),
      completedBy: uid,
      statusUpdatedAt: new Date(),
    });

    return {
      consumerId: inquiry.consumerId,
      productName: inquiry.productSnapshot?.name || "the product",
      farmerName: inquiry.farmerSnapshot?.fullname || "Farmer",
      productId: inquiry.productId,
    };
  });

  // --- Notify consumer that transaction was completed ---
  createNotificationFireAndForget({
    notificationId: getInquiryNotificationId(inquiryId, "completed", inquiryData.consumerId),
    recipientId: inquiryData.consumerId,
    actorId: uid,
    type: "inquiry",
    title: "Transaction Completed",
    body: `${inquiryData.farmerName} confirmed the transaction for "${inquiryData.productName}". You can now leave a review.`,
    entityType: "inquiry",
    entityId: inquiryId,
    data: {
      inquiryId,
      eventType: "completed",
      productId: inquiryData.productId,
      productName: inquiryData.productName,
    },
  });
}

export async function rejectProof(inquiryId, uid) {
  if (!inquiryId || !uid) {
    throw createError("Missing inquiry information.", 400);
  }

  const inquiryRef = db.collection("inquiries").doc(inquiryId);

  const inquiryData = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(inquiryRef);

    if (!snapshot.exists) {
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

    return {
      consumerId: inquiry.consumerId,
      productName: inquiry.productSnapshot?.name || "the product",
      farmerName: inquiry.farmerSnapshot?.fullname || "Farmer",
      productId: inquiry.productId,
    };
  });

  // --- Notify consumer that proof was rejected ---
  createNotificationFireAndForget({
    notificationId: getInquiryNotificationId(inquiryId, "proof_rejected", inquiryData.consumerId),
    recipientId: inquiryData.consumerId,
    actorId: uid,
    type: "inquiry",
    title: "Proof Rejected",
    body: `${inquiryData.farmerName} rejected the transaction proof for "${inquiryData.productName}". Please upload a new proof.`,
    entityType: "inquiry",
    entityId: inquiryId,
    data: {
      inquiryId,
      eventType: "proof_rejected",
      productId: inquiryData.productId,
      productName: inquiryData.productName,
    },
  });
}

export async function cancelInquiry(inquiryId, uid, role) {
  if (!inquiryId || !uid || !role) {
    throw createError("Missing inquiry information.", 400);
  }

  const inquiryRef = db.collection("inquiries").doc(inquiryId);

  const inquiryData = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(inquiryRef);

    if (!snapshot.exists) {
      throw createError("Inquiry not found.", 404);
    }

    const inquiry = snapshot.data();
    const currentStatus = normalizeStatus(inquiry.status);

    assertTransition({ inquiry, currentStatus, targetStatus: "cancelled", uid, role });

    // --- Release reserved quantity for pre-order inquiries ---
    const inquiryType = inquiry.type === "preorder" ? "preorder" : "standard";
    if (inquiryType === "preorder" && inquiry.productId) {
      const productRef = db.collection("products").doc(inquiry.productId);
      const productSnap = await transaction.get(productRef);

      if (productSnap.exists) {
        const productData = productSnap.data();
        const reserved = Number(productData.reservedQuantity ?? 0);
        const quantity = normalizeQuantity(inquiry.quantity);
        const newReserved = Math.max(0, reserved - quantity);

        transaction.update(productRef, {
          reservedQuantity: newReserved,
          updatedAt: new Date(),
        });
      }
    }

    transaction.update(inquiryRef, {
      status: "cancelled",
      cancelledAt: new Date(),
      cancelledBy: uid,
      statusUpdatedAt: new Date(),
    });

    return {
      farmerId: inquiry.farmerId,
      consumerId: inquiry.consumerId,
      productName: inquiry.productSnapshot?.name || "the product",
      farmerName: inquiry.farmerSnapshot?.fullname || "Farmer",
      consumerName: inquiry.consumerSnapshot?.fullname || "Consumer",
      type: inquiryType,
      productId: inquiry.productId,
    };
  });

  // --- Notify the other party that the inquiry was cancelled ---
  const recipientId = uid === inquiryData.farmerId ? inquiryData.consumerId : inquiryData.farmerId;
  const actorName = uid === inquiryData.farmerId ? inquiryData.farmerName : inquiryData.consumerName;
  const isPreOrder = inquiryData.type === "preorder";

  createNotificationFireAndForget({
    notificationId: getInquiryNotificationId(inquiryId, "cancelled", recipientId),
    recipientId,
    actorId: uid,
    type: "inquiry",
    title: isPreOrder ? "Pre-order Cancelled" : "Transaction Cancelled",
    body: isPreOrder
      ? `${actorName} cancelled the pre-order for "${inquiryData.productName}". The reserved quantity has been released.`
      : `${actorName} cancelled the transaction for "${inquiryData.productName}".`,
    entityType: "inquiry",
    entityId: inquiryId,
    data: {
      inquiryId,
      eventType: "cancelled",
      productId: inquiryData.productId,
      productName: inquiryData.productName,
      type: inquiryData.type,
    },
  });
}
