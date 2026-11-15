import { db } from "../../config/firebase.js";

const RATING_MIN = 1;
const RATING_MAX = 5;
const COMMENT_MAX_LENGTH = 1000;

function createError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  if (statusCode < 500) {
    error.expose = true;
  }
  return error;
}

function normalizeRating(value, fieldName) {
  const rating = Number(value);

  if (
    !Number.isFinite(rating) ||
    rating < RATING_MIN ||
    rating > RATING_MAX
  ) {
    throw createError(
      `${fieldName} must be between ${RATING_MIN} and ${RATING_MAX}.`,
      400,
    );
  }

  return Math.round(rating * 10) / 10;
}

function normalizeComment(value) {
  if (value === undefined || value === null || value === "") {
    return "";
  }

  if (typeof value !== "string") {
    throw createError("Review comment must be text.", 400);
  }

  const comment = value.trim();

  if (comment.length > COMMENT_MAX_LENGTH) {
    throw createError(
      `Review comment must be at most ${COMMENT_MAX_LENGTH} characters.`,
      400,
    );
  }

  return comment;
}

async function assertReviewEligible(inquiryId, actorUid, transaction) {
  const inquiryRef = db.collection("inquiries").doc(inquiryId);

  const snapshot = await transaction.get(inquiryRef);

  if (!snapshot.exists) {
    throw createError("Inquiry not found.", 404);
  }

  const inquiry = snapshot.data();

  if (inquiry.status !== "completed") {
    throw createError("Only completed transactions can be reviewed.", 400);
  }

  if (inquiry.consumerId !== actorUid) {
    throw createError("Only the consumer can review this transaction.", 403);
  }

  if (inquiry.reviewed === true) {
    throw createError("This transaction has already been reviewed.", 409);
  }

  return inquiry;
}

/**
 * Submit the farmer and product reviews for a completed transaction.
 *
 * Identity comes from the verified Firebase ID token (actorUid). The server
 * validates the inquiry (exists, completed, belongs to the consumer, not yet
 * reviewed) and writes `reviews/{inquiryId}` + `product-reviews/{inquiryId}`
 * atomically with the `reviewed` flag on the inquiry.
 */
export async function submitTransactionReview(actorUid, data = {}) {
  const {
    inquiryId,
    farmerRating,
    farmerComment,
    productRating,
    productComment,
  } = data;

  if (!inquiryId || typeof inquiryId !== "string" || !inquiryId.trim()) {
    throw createError("Inquiry ID is required.", 400);
  }

  const farmerRatingNum = normalizeRating(farmerRating, "Farmer rating");
  const productRatingNum = normalizeRating(productRating, "Product rating");
  const farmerCommentText = normalizeComment(farmerComment);
  const productCommentText = normalizeComment(productComment);

  await db.runTransaction(async (transaction) => {
    const inquiry = await assertReviewEligible(inquiryId, actorUid, transaction);

    const inquiryRef = db.collection("inquiries").doc(inquiryId);
    const farmerReviewsRef = db.collection("reviews");
    const productReviewsRef = db.collection("product-reviews");
    const now = new Date();

    transaction.set(farmerReviewsRef.doc(inquiryId), {
      inquiryId,
      farmerId: inquiry.farmerId,
      reviewerId: actorUid,

      rating: farmerRatingNum,
      comment: farmerCommentText,

      createdAt: now,
    });

    transaction.set(productReviewsRef.doc(inquiryId), {
      inquiryId,
      productId: inquiry.productId,
      reviewerId: actorUid,

      rating: productRatingNum,
      comment: productCommentText,

      createdAt: now,
    });

    transaction.update(inquiryRef, {
      reviewed: true,
      farmerReviewId: inquiryId,
      productReviewId: inquiryId,
      reviewedAt: now,
    });
  });

  // Persist rating aggregates so UI reads are O(1). Best-effort and
  // non-fatal: failures never block the review submission.
  const inquiryRef = db.collection("inquiries").doc(inquiryId);
  const inquirySnapshot = await inquiryRef.get();
  const inquiry = inquirySnapshot.exists ? inquirySnapshot.data() : null;

  if (inquiry?.farmerId) {
    await refreshFarmerRating(inquiry.farmerId);
  }

  if (inquiry?.productId) {
    await refreshProductRating(inquiry.productId);
  }

  return {
    inquiryId,
    farmerReviewId: inquiryId,
    productReviewId: inquiryId,
  };
}

/*
 * ============================================================
 * READ — FARMER REVIEWS
 * ============================================================
 */

function serializeReview(doc) {
  const data = doc.data();
  return {
    id: doc.id,
    ...data,
    createdAt: data.createdAt?.toDate?.() ?? data.createdAt ?? null,
  };
}

export async function listFarmerReviews(farmerId, { limit: pageSize = 20, cursor = null } = {}) {
  pageSize = Math.min(Math.max(Math.floor(pageSize), 1), 100);

  let query = db
    .collection("reviews")
    .where("farmerId", "==", farmerId)
    .orderBy("createdAt", "desc")
    .orderBy("__name__", "asc")
    .limit(pageSize + 1);

  if (cursor) {
    const cursorDoc = await db.collection("reviews").doc(cursor).get();
    if (cursorDoc.exists) {
      const cursorData = cursorDoc.data();
      query = query.startAfter(cursorData.createdAt, cursorDoc.id);
    }
  }

  const snapshot = await query.get();

  const hasMore = snapshot.docs.length > pageSize;
  const docs = snapshot.docs.slice(0, pageSize);
  const nextCursor = hasMore ? docs[docs.length - 1].id : null;

  return { items: docs.map(serializeReview), cursor: nextCursor, hasMore };
}

export async function getFarmerReviewSummary(farmerId) {
  // Prefer denormalized data on the farmer/user document (written by
  // refreshFarmerRating) to avoid scanning up to 1 000 review docs.
  const farmerDoc = await db.collection("farmers").doc(farmerId).get();
  if (farmerDoc.exists) {
    const d = farmerDoc.data();
    if (d.reviewCount > 0) {
      return { average: Number(d.rating || 0), count: Number(d.reviewCount || 0) };
    }
  }

  // Fallback: legacy data not yet denormalized — aggregate from reviews.
  const snapshot = await db
    .collection("reviews")
    .where("farmerId", "==", farmerId)
    .limit(1000)
    .get();

  const count = snapshot.size;
  let total = 0;

  snapshot.forEach((doc) => {
    total += Number(doc.data().rating || 0);
  });

  const average = count > 0 ? Number((total / count).toFixed(1)) : 0;

  return { average, count };
}

export async function getInquiryFarmerReview(inquiryId) {
  const snapshot = await db.collection("reviews").doc(inquiryId).get();

  if (!snapshot.exists) {
    return null;
  }

  return serializeReview(snapshot);
}

/*
 * ============================================================
 * READ — PRODUCT REVIEWS
 * ============================================================
 */

export async function listProductReviews(productId, { limit: pageSize = 20, cursor = null } = {}) {
  pageSize = Math.min(Math.max(Math.floor(pageSize), 1), 100);

  let query = db
    .collection("product-reviews")
    .where("productId", "==", productId)
    .orderBy("createdAt", "desc")
    .orderBy("__name__", "asc")
    .limit(pageSize + 1);

  if (cursor) {
    const cursorDoc = await db.collection("product-reviews").doc(cursor).get();
    if (cursorDoc.exists) {
      const cursorData = cursorDoc.data();
      query = query.startAfter(cursorData.createdAt, cursorDoc.id);
    }
  }

  const snapshot = await query.get();

  const hasMore = snapshot.docs.length > pageSize;
  const docs = snapshot.docs.slice(0, pageSize);
  const nextCursor = hasMore ? docs[docs.length - 1].id : null;

  return { items: docs.map(serializeReview), cursor: nextCursor, hasMore };
}

export async function getProductReviewSummaries(productIds) {
  const summaries = new Map();

  for (let i = 0; i < productIds.length; i += 30) {
    const batch = productIds.slice(i, i + 30);

    if (!batch.length) continue;

    const snapshot = await db
      .collection("product-reviews")
      .where("productId", "in", batch)
      .limit(1000)
      .get();

    snapshot.forEach((doc) => {
      const review = doc.data();
      const existing = summaries.get(review.productId) ?? { total: 0, count: 0 };
      existing.total += Number(review.rating);
      existing.count += 1;
      summaries.set(review.productId, existing);
    });
  }

  const result = {};

  for (const [productId, summary] of summaries) {
    result[productId] = {
      average: Number((summary.total / summary.count).toFixed(1)),
      count: summary.count,
    };
  }

  return result;
}

export async function getProductReviewProofs(productId) {
  if (!productId || typeof productId !== "string" || !productId.trim()) {
    return {};
  }

  const snapshot = await db
    .collection("product-reviews")
    .where("productId", "==", productId)
    .limit(1000)
    .get();

  const inquiryIds = [
    ...new Set(snapshot.docs.map((doc) => doc.data().inquiryId).filter(Boolean)),
  ];

  const inquirySnapshots = await Promise.all(
    inquiryIds.map((id) =>
      db.collection("inquiries").doc(id).get().catch(() => null),
    ),
  );

  const result = {};
  inquirySnapshots.forEach((snap) => {
    if (!snap || !snap.exists) return;
    const data = snap.data();
    // Only completed transactions expose their proof photo, and only when a
    // proof was actually submitted. Access control for the endpoint itself is
    // enforced by `authenticate` in the route layer.
    if (data?.status === "completed" && data?.proof?.url) {
      result[snap.id] = data.proof.url;
    }
  });

  return result;
}

export async function getInquiryProductReview(inquiryId) {
  const snapshot = await db.collection("product-reviews").doc(inquiryId).get();

  if (!snapshot.exists) {
    return null;
  }

  return serializeReview(snapshot);
}

async function refreshFarmerRating(farmerId) {
  try {
    // Aggregate from the source collection rather than getFarmerReviewSummary():
    // that helper returns this function's own previous write as soon as
    // reviewCount > 0, which froze the public farmer rating at the first review.
    const snapshot = await db
      .collection("reviews")
      .where("farmerId", "==", farmerId)
      .limit(1000)
      .get();

    let total = 0;
    const count = snapshot.size;

    snapshot.forEach((doc) => {
      total += Number(doc.data().rating || 0);
    });

    const average = count > 0 ? Number((total / count).toFixed(1)) : 0;

    const updates = { rating: average, reviewCount: count };

    await Promise.all([
      db.collection("farmers").doc(farmerId).update(updates).catch(() => {}),
      db.collection("users").doc(farmerId).update(updates).catch(() => {}),
    ]);
  } catch {
    // Non-fatal aggregation failure
  }
}

async function refreshProductRating(productId) {
  try {
    const snapshot = await db
      .collection("product-reviews")
      .where("productId", "==", productId)
      .limit(1000)
      .get();

    let total = 0;
    const count = snapshot.size;

    snapshot.forEach((doc) => {
      total += Number(doc.data().rating || 0);
    });

    const average = count > 0 ? Number((total / count).toFixed(1)) : 0;

    await db.collection("products").doc(productId).update({
      ratingSummary: { average, count },
      productRating: average,
      reviewCount: count,
    });
  } catch {
    // Non-fatal aggregation failure
  }
}