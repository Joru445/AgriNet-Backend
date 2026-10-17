import { db } from "../../config/firebase.js";
import {
  createNotificationFireAndForget,
  getInquiryNotificationId,
} from "../notifications/notification.service.js";

const INQUIRY_PAGE_SIZE = 12;
export const INQUIRY_GROUPS = Object.freeze({
  requests: ["pending", "awaiting_agreement"],
  confirmed: ["accepted", "reserved", "confirmed"],
  preparation: ["preparing", "ready"],
  "in-progress": ["ongoing", "awaiting_proof", "proof_submitted"],
  completed: ["completed", "resolved"],
  cancelled: ["cancelled"],
});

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
    confirmedAt: serializeTimestamp(data.confirmedAt),
    preparingAt: serializeTimestamp(data.preparingAt),
    readyAt: serializeTimestamp(data.readyAt),
  };
}

function dateMillis(value) {
  if (!value) return 0;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (typeof value.toDate === "function") return value.toDate().getTime();
  const millis = new Date(value).getTime();
  return Number.isFinite(millis) ? millis : 0;
}

function buildAgreement(product, quantity, proposal = {}, now = Date.now()) {
  const price = Number(proposal.unitPrice ?? product.price);
  if (!Number.isFinite(price) || price <= 0 || price > 10000000) throw createError("Invalid agreed unit price", 400);
  const method = proposal.collectionMethod ?? "coordinate_in_chat";
  if (!["pickup", "delivery", "coordinate_in_chat"].includes(method)) throw createError("Invalid collection method", 400);
  const lead = Number(product.preparationLeadHours ?? 0);
  // Relative lead times start only AFTER consumer confirmation; never start
  // the kakanin production clock while a proposal awaits buyer approval.
  const requested = proposal.readyAt || (product.preorderPolicy === "made_to_order" ? null :
    (product.expectedAvailableDate?.toDate?.()?.toISOString?.() ?? product.expectedAvailableDate ?? null));
  const readyAt = requested ? new Date(requested) : null;
  if (readyAt && (!Number.isFinite(readyAt.getTime()) || readyAt.getTime() < now - 60000)) throw createError("The proposed ready date must not be in the past", 400);
  const note = (value, limit = 500) => typeof value === "string" ? value.trim().slice(0, limit) : "";
  return {
    quantity, unitPrice: price, totalPrice: Number((price * quantity).toFixed(2)),
    unit: String(product.unit ?? ""), collectionMethod: method,
    preparationLeadHours: lead,
    readyAt: readyAt ? readyAt.toISOString() : null,
    consumerInstructions: note(proposal.consumerInstructions),
    sellerNotes: note(proposal.sellerNotes),
  };
}

function isListingExpired(product) {
  return Boolean(product.archivedAt || (dateMillis(product.expiresAt) && dateMillis(product.expiresAt) <= Date.now()));
}

/*
 * ============================================================
 * GET INQUIRIES
 * ============================================================
 */

export async function getInquiries(uid, role, { cursor = null, limit: pageSize = INQUIRY_PAGE_SIZE, group = null } = {}) {
  if (!uid || !role) {
    throw createError("Missing user information.", 400);
  }

  pageSize = Math.min(Math.max(Math.floor(pageSize || INQUIRY_PAGE_SIZE), 1), INQUIRY_PAGE_SIZE);
  if (group && group !== "all" && !INQUIRY_GROUPS[group]) throw createError("Invalid inquiry group.", 400);

  const field = role === "farmer" ? "farmerId" : "consumerId";

  let query = db
    .collection("inquiries")
    .where(field, "==", uid);
  if (group && group !== "all") query = query.where("status", "in", INQUIRY_GROUPS[group]);
  query = query.orderBy("createdAt", "desc")
    .orderBy("__name__", "asc")
    .limit(pageSize + 1);

  if (cursor) {
    const cursorDoc = await db.collection("inquiries").doc(cursor).get();
    if (cursorDoc.exists && cursorDoc.data()[field] === uid &&
        (!group || group === "all" || INQUIRY_GROUPS[group].includes(cursorDoc.data().status))) {
      const cursorData = cursorDoc.data();
      query = query.startAfter(cursorData.createdAt, cursorDoc.id);
    } else {
      throw createError("Invalid inquiry cursor.", 400);
    }
  }

  const snapshot = await query.get();

  const hasMore = snapshot.docs.length > pageSize;
  const docs = snapshot.docs.slice(0, pageSize);
  const nextCursor = hasMore ? docs[docs.length - 1].id : null;

  const items = docs.map(serializeInquiry);

  return { items, cursor: nextCursor, hasMore, group: group || "all" };
}

export async function getInquiryGroupCounts(uid, role) {
  if (!uid || !role) throw createError("Missing user information.", 400);
  const fields = role === "farmer" ? ["farmerId"] : role === "consumer" ? ["consumerId"] : ["consumerId", "farmerId"];
  const entries = await Promise.all(Object.entries(INQUIRY_GROUPS).map(async ([group, statuses]) => {
    const counts = await Promise.all(fields.map((field) => db.collection("inquiries")
      .where(field, "==", uid).where("status", "in", statuses).count().get()));
    return [group, counts.reduce((total, snapshot) => total + Number(snapshot.data().count || 0), 0)];
  }));
  return Object.fromEntries(entries);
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
    counterOffer = false,
    proposal = {},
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
    if (isListingExpired(productData) || productData.available === false) {
      throw createError("This listing is expired, archived, or unavailable for new inquiries.", 409);
    }

    if (
      !conversationSnap.exists ||
      !conversationSnap.data().participants?.includes(farmerId) ||
      !conversationSnap.data().participants?.includes(consumerId)
    ) {
      throw createError("The inquiry conversation is invalid.", 400);
    }

    const requestedQuantity = normalizeQuantity(messageData.quantity);
    const quantity = counterOffer ? normalizeQuantity(proposal.quantity ?? requestedQuantity) : requestedQuantity;
    if (!Number.isInteger(quantity)) throw createError("Quantity must be a whole number", 400);

    if (quantity <= 0) {
      throw createError("The inquiry quantity must be greater than zero.", 400);
    }

    // --- Determine selling mode (missing = "available") ---
    const sellingMode = productData.sellingMode === "preorder" ? "preorder" : "available";
    if (counterOffer && sellingMode !== "preorder") throw createError("Counteroffers are supported for pre-orders", 400);
    const agreement = buildAgreement(productData, quantity, counterOffer ? proposal : {}, Date.now());
    // A counteroffer is not yet a commitment: no stock/capacity reservation
    // occurs until the consumer explicitly accepts this agreement.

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

      // Do NOT reserve capacity yet: the consumer must explicitly accept the
      // seller's terms. acceptPreorderAgreement reserves inside a transaction.
      // Checking current capacity here is advisory; it is checked again on
      // acceptance so two concurrent confirmations cannot overbook.
    } else {
      // Reserve standard inventory atomically when accepting an inquiry.
      const stock = Number(productData.stock);
      const committed = Number(productData.reservedStock ?? 0);
      if (productData.available !== true || !Number.isInteger(stock) ||
          !Number.isInteger(committed) || quantity > stock - committed) {
        throw createError("The requested quantity is no longer available.", 400);
      }
      transaction.update(productRef, {
        reservedStock: committed + quantity,
        updatedAt: new Date(),
      });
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
      status: sellingMode === "preorder" ? "awaiting_agreement" : "accepted",
      type: sellingMode === "preorder" ? "preorder" : "standard",
      agreement,
      agreementVersion: 1,
      agreementHistory: [{ version: 1, proposedBy: farmerId, acceptedBy: null, terms: agreement, recordedAt: new Date() }],
      confirmedAt: null,
      preparingAt: null,
      readyAt: null,
      productSnapshot: {
        sellingMode,
        name: productData.name ?? "Product",
        price: Number(productData.price ?? 0),
        unit: productData.unit ?? "",
        imageUrl: getImageUrl(productData.images),
      },
      consumerSnapshot: getPersonSnapshot(consumerData, consumerId),
      farmerSnapshot: getPersonSnapshot(farmerData, farmerId),
      createdAt: new Date(),
      acceptedAt: sellingMode === "preorder" ? null : new Date(),
      reservedAt: null,
      statusUpdatedAt: new Date(),
      proof: null,
      proofSubmittedAt: null,
      proofRejectedAt: null,
      proofRejectedBy: null,
      completedAt: null,
    });

    transaction.update(messageRef, {
      inquiryStatus: sellingMode === "preorder" ? "awaiting_agreement" : "accepted",
      inquiryId: messageId,
      acceptedAt: new Date(),
    });

    return {
      inquiryId: messageId,
      productName: productData.name ?? "Product",
      farmerName: farmerData.fullname || "Farmer",
      type: sellingMode === "preorder" ? "preorder" : "standard",
      isCounterOffer: counterOffer,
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
    title: isPreOrder ? "Pre-order proposal awaiting confirmation" : "Inquiry Accepted",
    body: isPreOrder
      ? `${result.farmerName} proposed terms for "${result.productName}". Review and accept before production can start.`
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
  if (!isFarmer && !isConsumer) throw createError("You cannot update this inquiry", 403);
  const preorder = inquiry.type === "preorder";
  const allowed =
    (!preorder && isFarmer && currentStatus === "accepted" && targetStatus === "ongoing") ||
    (preorder && isConsumer && currentStatus === "ready" && targetStatus === "ongoing") ||
    (isConsumer && currentStatus === "ongoing" && targetStatus === "awaiting_proof") ||
    (["accepted", "ongoing", "reserved", "confirmed", "awaiting_agreement"].includes(currentStatus) && targetStatus === "cancelled");
  if (!allowed) throw createError("This inquiry cannot make that status change", 409);
}

/** Confirm the seller's counteroffer and atomically reserve order capacity. */
export async function acceptPreorderAgreement(inquiryId, uid) {
  const ref = db.collection("inquiries").doc(inquiryId);
  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw createError("Inquiry not found", 404);
    const order = snap.data();
    if (order.consumerId !== uid) throw createError("Only the consumer can accept these terms", 403);
    if (order.type !== "preorder" || order.status !== "awaiting_agreement") throw createError("No pending agreement", 409);
    const productRef = db.collection("products").doc(order.productId);
    const product = await tx.get(productRef);
    if (!product.exists) throw createError("Product no longer exists", 404);
    const data = product.data();
    // Existing proposals cannot be accepted after a listing is withdrawn.
    if (isListingExpired(data) || data.available === false || data.sellingMode !== "preorder") throw createError("This listing is no longer accepting pre-orders", 409);
    const cutoff = dateMillis(data.preOrderDeadline);
    if (cutoff && Date.now() > cutoff) throw createError("The pre-order deadline has passed", 409);
    const quantity = normalizeQuantity(order.agreement?.quantity);
    const reserved = Number(data.reservedQuantity ?? 0);
    const limit = Number(data.preOrderLimit ?? 0);
    if (!Number.isInteger(quantity) || quantity <= 0 || reserved + quantity > limit) throw createError("Pre-order capacity is no longer sufficient", 409);
    const relativeLead = Number(order.agreement?.preparationLeadHours ?? data.preparationLeadHours ?? 0);
    const estimatedReadyAt = order.agreement?.readyAt ||
      (relativeLead > 0 ? new Date(Date.now() + relativeLead * 3600000).toISOString() : null);
    const messageRef = db.collection("messages").doc(order.inquiryMessageId || inquiryId);
    const messageSnap = await tx.get(messageRef);
    // Firestore requires all reads to finish before the first write.
    tx.update(productRef, { reservedQuantity: reserved + quantity, updatedAt: new Date() });
    tx.update(ref, {
      status: "confirmed", confirmedAt: new Date(), reservedAt: new Date(), estimatedReadyAt,
      agreementHistory: [...(order.agreementHistory ?? []).slice(-19), {
        version: order.agreementVersion ?? 1, acceptedBy: uid, terms: order.agreement, recordedAt: new Date(),
      }], statusUpdatedAt: new Date(),
    });
    if (messageSnap.exists) tx.update(messageRef, { inquiryStatus: "confirmed" });
    return order;
  });
  createNotificationFireAndForget({
    notificationId: getInquiryNotificationId(inquiryId, "agreement_confirmed", result.farmerId),
    recipientId: result.farmerId, actorId: uid, type: "inquiry", title: "Pre-order confirmed",
    body: `Your customer confirmed the agreed terms for "${result.productSnapshot?.name ?? "the order"}".`,
    entityType: "inquiry", entityId: inquiryId,
    data: { inquiryId, eventType: "agreement_confirmed", productId: result.productId },
  });
}

/** Seller controls preparation/readiness of EACH order, never the listing. */
export async function advancePreorder(inquiryId, uid, target) {
  if (!["preparing", "ready"].includes(target)) throw createError("Invalid preparation status", 400);
  const ref = db.collection("inquiries").doc(inquiryId);
  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw createError("Inquiry not found", 404);
    const order = snap.data();
    if (order.farmerId !== uid) throw createError("Only this order's farmer can mark preparation status", 403);
    const state = normalizeStatus(order.status);
    // Allow old 'reserved' preorders to progress without changing the product.
    const valid = order.type === "preorder" &&
      ((target === "preparing" && ["confirmed", "reserved"].includes(state)) ||
       (target === "ready" && ["preparing", "confirmed", "reserved"].includes(state)));
    if (!valid) throw createError("Invalid pre-order preparation transition", 409);
    tx.update(ref, {
      status: target,
      ...(target === "preparing" ? { preparingAt: new Date() } : { readyAt: new Date() }),
      statusUpdatedAt: new Date(),
    });
    return order;
  });
  createNotificationFireAndForget({
    notificationId: getInquiryNotificationId(inquiryId, target, result.consumerId),
    recipientId: result.consumerId, actorId: uid, type: "inquiry",
    title: target === "ready" ? "Your pre-order is ready" : "Your pre-order is being prepared",
    body: `"${result.productSnapshot?.name ?? "Your order"}" is ${target === "ready" ? "ready for collection" : "being prepared"}.`,
    entityType: "inquiry", entityId: inquiryId,
    data: { inquiryId, eventType: target, productId: result.productId },
  });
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
     * Made-to-order preOrderLimit is simultaneous production capacity. Free a
     * slot after each successfully completed order. Scheduled/harvest limits
     * represent a single finite batch and remain consumed on completion.
     * Older products with no policy retain their original committed count.
     */
    if (inquiry.type === "preorder") {
      const productRef = db.collection("products").doc(productId);
      const productSnap = await transaction.get(productRef);
      if (productSnap.exists && productSnap.data().preorderPolicy === "made_to_order") {
        const reserved = Math.max(0, Number(productSnap.data().reservedQuantity ?? 0) - quantity);
        transaction.update(productRef, { reservedQuantity: reserved, updatedAt: new Date() });
      }
    } else {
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
      const reservedStock = Math.max(0, Number(productData.reservedStock ?? 0) - quantity);

      transaction.update(productRef, {
        stock: newStock,
        reservedStock,
        available: newStock - reservedStock > 0,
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
    if (inquiryType === "preorder" && inquiry.productId && currentStatus !== "awaiting_agreement") {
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

    if (inquiryType === "standard" && inquiry.productId) {
      const productRef = db.collection("products").doc(inquiry.productId);
      const productSnap = await transaction.get(productRef);
      if (productSnap.exists) {
        const productData = productSnap.data();
        const reservedStock = Math.max(0, Number(productData.reservedStock ?? 0) - normalizeQuantity(inquiry.quantity));
        transaction.update(productRef, { reservedStock, updatedAt: new Date() });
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
      ? `${actorName} cancelled the pre-order for "${inquiryData.productName}".`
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
