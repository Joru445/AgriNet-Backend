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

async function refreshFarmerRating(farmerId) {
  try {
    const snapshot = await db
      .collection("reviews")
      .where("farmerId", "==", farmerId)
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