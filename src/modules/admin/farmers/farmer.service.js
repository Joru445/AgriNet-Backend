import { db } from "../../../config/firebase.js";
import { createNotificationFireAndForget } from "../../notifications/notification.service.js";
import { createAuditLog } from "../audit/audit.service.js";

function getVerificationNotificationId(farmerId, eventType) {
  return `verification_${farmerId}_${eventType}`;
}

/**
 * Set or revoke farmer verification status.
 *
 * Writes the full verification state to both farmers/{uid}
 * and users/{uid} (if each doc exists), logs an audit entry,
 * and notifies the farmer.
 *
 * Verified  → verificationStatus "approved"
 * Unverified → verificationStatus "not_applied"
 */
export async function setFarmerVerification(uid, verified, requesterUid) {
  if (!uid) {
    const error = new Error("Farmer UID is required.");
    error.statusCode = 400;
    error.expose = true;
    throw error;
  }

  if (typeof verified !== "boolean") {
    const error = new Error("Verification value must be true or false.");
    error.statusCode = 400;
    error.expose = true;
    throw error;
  }

  const farmerRef = db.collection("farmers").doc(uid);
  const userRef = db.collection("users").doc(uid);

  const [farmerSnap, userSnap] = await Promise.all([
    farmerRef.get(),
    userRef.get(),
  ]);

  if (!farmerSnap.exists && !userSnap.exists) {
    const error = new Error("Farmer not found.");
    error.statusCode = 404;
    error.expose = true;
    throw error;
  }

  const farmerData = farmerSnap.exists ? farmerSnap.data() : {};
  const userData = userSnap.exists ? userSnap.data() : {};
  const currentStatus =
    farmerData.verificationStatus || userData.verificationStatus || "not_applied";

  const now = new Date();

  const farmerUpdates = {
    verified,
    verificationStatus: verified ? "approved" : "not_applied",
    verifiedAt: verified ? now : null,
    verifiedBy: verified ? requesterUid : null,
    verificationReviewedAt: now,
    verificationReviewedBy: requesterUid,
    verificationRejectionReason: null,
    updatedAt: now,
  };

  const userUpdates = {
    verified,
    verificationStatus: verified ? "approved" : "not_applied",
    verifiedAt: verified ? now : null,
    verifiedBy: verified ? requesterUid : null,
    verificationReviewedAt: now,
    verificationReviewedBy: requesterUid,
    verificationRejectionReason: null,
    updatedAt: now,
  };

  const updateOps = [];
  if (farmerSnap.exists) {
    updateOps.push(farmerRef.update(farmerUpdates));
  }
  if (userSnap.exists) {
    updateOps.push(userRef.update(userUpdates));
  }

  await Promise.all(updateOps);

  const auditAction = verified
    ? "farmer_verification_approved"
    : "farmer_verification_revoked";

  createAuditLog({
    adminId: requesterUid,
    action: auditAction,
    targetType: "farmer",
    targetId: uid,
    metadata: { previousStatus: currentStatus, verified },
  });

  const farmerName = farmerData.fullname || userData.fullname || "Farmer";
  const eventType = verified ? "approved" : "revoked";
  const title = verified ? "Verification Approved" : "Verification Revoked";
  const body = verified
    ? `Congratulations, ${farmerName}! Your farmer verification has been approved.`
    : `Hello ${farmerName}, your farmer verification has been revoked. You may re-apply if needed.`;

  createNotificationFireAndForget({
    notificationId: getVerificationNotificationId(uid, eventType),
    recipientId: uid,
    actorId: requesterUid,
    type: "verification",
    title,
    body,
    entityType: "farmer",
    entityId: uid,
    data: { verificationStatus: verified ? "approved" : "not_applied" },
  });

  return {
    uid,
    verified,
    verificationStatus: verified ? "approved" : "not_applied",
  };
}
