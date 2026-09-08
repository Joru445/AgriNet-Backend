import { db } from "../../../config/firebase.js";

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

/**
 * Get the farmer's verification status.
 *
 * Reads from both users/{uid} and farmers/{uid} to get the merged state.
 * The farmer can only read their own verification.
 */
export async function getFarmerVerification(farmerId) {
  if (!farmerId) {
    throw createError("Farmer ID is required.", 400);
  }

  const [userSnap, farmerSnap] = await Promise.all([
    db.collection("users").doc(farmerId).get(),
    db.collection("farmers").doc(farmerId).get(),
  ]);

  if (!userSnap.exists && !farmerSnap.exists) {
    throw createError("Farmer not found.", 404);
  }

  const userData = userSnap.exists ? userSnap.data() : {};
  const farmerData = farmerSnap.exists ? farmerSnap.data() : {};

  const verificationStatus =
    farmerData.verificationStatus || userData.verificationStatus || "not_applied";

  return {
    uid: farmerId,
    verificationStatus,
    verified: Boolean(farmerData.verified || userData.verified),
    verificationSubmittedAt: serializeTimestamp(
      farmerData.verificationSubmittedAt || userData.verificationSubmittedAt,
    ),
    verificationReviewedAt: serializeTimestamp(
      farmerData.verificationReviewedAt || userData.verificationReviewedAt,
    ),
    verificationReviewedBy:
      farmerData.verificationReviewedBy || userData.verificationReviewedBy || null,
    verificationRejectionReason:
      farmerData.verificationRejectionReason || userData.verificationRejectionReason || null,
  };
}

/**
 * Submit a farmer verification application.
 *
 * Only allows submission when:
 * - Current status is "not_applied" or "rejected" (resubmission allowed)
 * - No duplicate pending applications
 *
 * Server determines farmer from authenticated token.
 */
export async function submitFarmerVerification(farmerId) {
  if (!farmerId) {
    throw createError("Farmer ID is required.", 400);
  }

  const farmerRef = db.collection("farmers").doc(farmerId);
  const userRef = db.collection("users").doc(farmerId);

  const [farmerSnap, userSnap] = await Promise.all([
    farmerRef.get(),
    userRef.get(),
  ]);

  if (!farmerSnap.exists && !userSnap.exists) {
    throw createError("Farmer not found.", 404);
  }

  const farmerData = farmerSnap.exists ? farmerSnap.data() : {};
  const userData = userSnap.exists ? userSnap.data() : {};

  const currentStatus =
    farmerData.verificationStatus || userData.verificationStatus || "not_applied";

  if (currentStatus === "pending") {
    throw createError(
      "You already have a pending verification application.",
      409,
    );
  }

  if (currentStatus === "approved") {
    throw createError(
      "Your account is already verified.",
      409,
    );
  }

  const now = new Date();
  const verificationData = {
    verificationStatus: "pending",
    verificationSubmittedAt: now,
    verificationReviewedAt: null,
    verificationReviewedBy: null,
    verificationRejectionReason: null,
    updatedAt: now,
  };

  // Update both collections if they exist
  const updates = [];
  if (farmerSnap.exists) {
    updates.push(farmerRef.update(verificationData));
  }
  if (userSnap.exists) {
    updates.push(userRef.update(verificationData));
  }

  await Promise.all(updates);

  return {
    uid: farmerId,
    verificationStatus: "pending",
    verificationSubmittedAt: now.getTime(),
  };
}
