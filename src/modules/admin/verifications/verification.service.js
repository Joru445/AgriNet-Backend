import { db } from "../../../config/firebase.js";
import { createNotificationFireAndForget } from "../../notifications/notification.service.js";
import { createAuditLog } from "../audit/audit.service.js";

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
 * Deterministic notification ID for verification events.
 * Exported for reuse by admin/farmers/farmer.service.js to avoid duplicate ID generators.
 */
export function getVerificationNotificationId(farmerId, eventType) {
  return `verification_${farmerId}_${eventType}`;
}

/**
 * List farmer verification applications.
 *
 * @param {Object} options
 * @param {string} [options.status] - Filter by verification status
 * @param {number} [options.limit=20] - Page size
 * @param {string} [options.cursor] - Pagination cursor
 */
export async function listFarmerVerifications({ status = null, limit = 20, cursor = null } = {}) {
  const effectiveLimit = Math.min(Math.max(1, limit), 50);

  // Query farmers collection for verification statuses
  let ref = db.collection("farmers");

  if (status) {
    ref = ref.where("verificationStatus", "==", status);
  }

  ref = ref.orderBy("verificationSubmittedAt", "desc").limit(effectiveLimit + 1);

  if (cursor) {
    try {
      const decoded = JSON.parse(
        Buffer.from(cursor, "base64url").toString("utf-8"),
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

  const snapshot = await ref.get();

  const verifications = snapshot.docs.map((doc) => {
    const data = doc.data();
    return {
      uid: doc.id,
      fullname: data.fullname || "",
      username: data.username || "",
      email: data.email || "",
      profilePicture: data.profilePicture || "",
      storeName: data.storeName || "",
      verificationStatus: data.verificationStatus || "not_applied",
      verified: Boolean(data.verified),
      verificationSubmittedAt: serializeTimestamp(data.verificationSubmittedAt),
      verificationReviewedAt: serializeTimestamp(data.verificationReviewedAt),
      verificationReviewedBy: data.verificationReviewedBy || null,
      verificationRejectionReason: data.verificationRejectionReason || null,
      createdAt: serializeTimestamp(data.createdAt),
    };
  });

  const hasMore = verifications.length > effectiveLimit;
  if (hasMore) {
    verifications.pop();
  }

  const lastDoc = snapshot.docs.at(hasMore ? effectiveLimit - 1 : -1);
  let nextCursor = null;
  if (lastDoc && hasMore) {
    const lastData = lastDoc.data();
    const lastTs = serializeTimestamp(lastData.verificationSubmittedAt);
    nextCursor = Buffer.from(
      JSON.stringify({ ts: lastTs, id: lastDoc.id }),
    ).toString("base64url");
  }

  // Get counts for each status
  const [pendingSnap, approvedSnap, rejectedSnap] = await Promise.all([
    db.collection("farmers").where("verificationStatus", "==", "pending").count().get(),
    db.collection("farmers").where("verificationStatus", "==", "approved").count().get(),
    db.collection("farmers").where("verificationStatus", "==", "rejected").count().get(),
  ]);

  return {
    verifications,
    cursor: nextCursor,
    hasMore,
    counts: {
      pending: pendingSnap.data().count,
      approved: approvedSnap.data().count,
      rejected: rejectedSnap.data().count,
    },
  };
}

/**
 * Get a specific farmer verification application.
 */
export async function getFarmerVerificationById(farmerId) {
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

  return {
    uid: farmerId,
    fullname: farmerData.fullname || userData.fullname || "",
    username: farmerData.username || userData.username || "",
    email: farmerData.email || userData.email || "",
    phone: farmerData.phone || userData.phone || "",
    profilePicture: farmerData.profilePicture || userData.profilePicture || "",
    storeName: farmerData.storeName || "",
    description: farmerData.description || "",
    location: farmerData.location || userData.location || null,
    verificationStatus:
      farmerData.verificationStatus || userData.verificationStatus || "not_applied",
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
    rating: Number(farmerData.rating || userData.rating || 0),
    reviewCount: Number(farmerData.reviewCount || userData.reviewCount || 0),
    createdAt: serializeTimestamp(farmerData.createdAt || userData.createdAt),
  };
}

/**
 * Approve a farmer verification.
 *
 * Sets verificationStatus to "approved" and verified to true.
 * Notifies the farmer.
 */
export async function approveFarmerVerification(farmerId, adminUid) {
  if (!farmerId) {
    throw createError("Farmer ID is required.", 400);
  }

  if (!adminUid) {
    throw createError("Admin UID is required.", 400);
  }

  const farmerRef = db.collection("farmers").doc(farmerId);
  const userRef = db.collection("users").doc(farmerId);

  const { farmerData, userData, currentStatus } = await db.runTransaction(async (tx) => {
    const [farmerSnap, userSnap] = await Promise.all([
      tx.get(farmerRef),
      tx.get(userRef),
    ]);

    if (!farmerSnap.exists && !userSnap.exists) {
      throw createError("Farmer not found.", 404);
    }

    const farmerData = farmerSnap.exists ? farmerSnap.data() : {};
    const userData = userSnap.exists ? userSnap.data() : {};
    const currentStatus =
      farmerData.verificationStatus || userData.verificationStatus || "not_applied";

    if (currentStatus !== "pending") {
      throw createError(
        `Cannot approve a farmer with status "${currentStatus}". Only pending applications can be approved.`,
        400,
      );
    }

    const now = new Date();
    const verificationData = {
      verificationStatus: "approved",
      verified: true,
      verificationReviewedAt: now,
      verificationReviewedBy: adminUid,
      verificationRejectionReason: null,
      updatedAt: now,
    };

    if (farmerSnap.exists) {
      tx.update(farmerRef, verificationData);
    }
    if (userSnap.exists) {
      tx.update(userRef, {
        verificationStatus: "approved",
        verified: true,
        verificationReviewedAt: now,
        verificationReviewedBy: adminUid,
        verificationRejectionReason: null,
        updatedAt: now,
      });
    }

    return { farmerData, userData, currentStatus };
  });

  createAuditLog({
    adminId: adminUid,
    action: "farmer_verification_approved",
    targetType: "farmer",
    targetId: farmerId,
    metadata: { previousStatus: currentStatus },
  });

  // Notify the farmer
  const farmerName = farmerData.fullname || userData.fullname || "Farmer";
  createNotificationFireAndForget({
    notificationId: getVerificationNotificationId(farmerId, "approved"),
    recipientId: farmerId,
    actorId: adminUid,
    type: "verification",
    title: "Verification Approved",
    body: `Congratulations, ${farmerName}! Your farmer verification has been approved.`,
    entityType: "farmer",
    entityId: farmerId,
    data: { verificationStatus: "approved" },
  });

  const now = new Date();
  return {
    uid: farmerId,
    verificationStatus: "approved",
    verified: true,
    verificationReviewedAt: now.getTime(),
    verificationReviewedBy: adminUid,
  };
}

/**
 * Reject a farmer verification.
 *
 * Sets verificationStatus to "rejected" and verified to false.
 * Requires a rejection reason. Notifies the farmer.
 */
export async function rejectFarmerVerification(farmerId, adminUid, reason) {
  if (!farmerId) {
    throw createError("Farmer ID is required.", 400);
  }

  if (!adminUid) {
    throw createError("Admin UID is required.", 400);
  }

  if (!reason || typeof reason !== "string" || reason.trim().length === 0) {
    throw createError("Rejection reason is required.", 400);
  }

  const trimmedReason = reason.trim();

  if (trimmedReason.length > 500) {
    throw createError("Rejection reason must be 500 characters or less.", 400);
  }

  const farmerRef = db.collection("farmers").doc(farmerId);
  const userRef = db.collection("users").doc(farmerId);

  const { farmerData, userData, currentStatus } = await db.runTransaction(async (tx) => {
    const [farmerSnap, userSnap] = await Promise.all([
      tx.get(farmerRef),
      tx.get(userRef),
    ]);

    if (!farmerSnap.exists && !userSnap.exists) {
      throw createError("Farmer not found.", 404);
    }

    const farmerData = farmerSnap.exists ? farmerSnap.data() : {};
    const userData = userSnap.exists ? userSnap.data() : {};
    const currentStatus =
      farmerData.verificationStatus || userData.verificationStatus || "not_applied";

    if (currentStatus !== "pending") {
      throw createError(
        `Cannot reject a farmer with status "${currentStatus}". Only pending applications can be rejected.`,
        400,
      );
    }

    const now = new Date();
    const verificationData = {
      verificationStatus: "rejected",
      verified: false,
      verificationReviewedAt: now,
      verificationReviewedBy: adminUid,
      verificationRejectionReason: trimmedReason,
      updatedAt: now,
    };

    if (farmerSnap.exists) {
      tx.update(farmerRef, verificationData);
    }
    if (userSnap.exists) {
      tx.update(userRef, {
        verificationStatus: "rejected",
        verified: false,
        verificationReviewedAt: now,
        verificationReviewedBy: adminUid,
        verificationRejectionReason: trimmedReason,
        updatedAt: now,
      });
    }

    return { farmerData, userData, currentStatus };
  });

  createAuditLog({
    adminId: adminUid,
    action: "farmer_verification_rejected",
    targetType: "farmer",
    targetId: farmerId,
    metadata: { previousStatus: currentStatus, reason: trimmedReason },
  });

  // Notify the farmer
  const farmerName = farmerData.fullname || userData.fullname || "Farmer";
  createNotificationFireAndForget({
    notificationId: getVerificationNotificationId(farmerId, "rejected"),
    recipientId: farmerId,
    actorId: adminUid,
    type: "verification",
    title: "Verification Rejected",
    body: `Hello ${farmerName}, your farmer verification was not approved. Reason: ${trimmedReason}`,
    entityType: "farmer",
    entityId: farmerId,
    data: { verificationStatus: "rejected", reason: trimmedReason },
  });

  const now = new Date();
  return {
    uid: farmerId,
    verificationStatus: "rejected",
    verified: false,
    verificationReviewedAt: now.getTime(),
    verificationReviewedBy: adminUid,
    verificationRejectionReason: trimmedReason,
  };
}
