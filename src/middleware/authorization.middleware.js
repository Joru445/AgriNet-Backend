import { db } from "../config/firebase.js";

export function requireActiveAccount(req, res, next) {
  // Check if suspension has expired and treat as active
  if (req.user.status === "suspended" && req.user.suspension) {
    const suspension = req.user.suspension;
    if (suspension.expiresAt) {
      const expiresAt = suspension.expiresAt?.toDate?.() ?? suspension.expiresAt;
      if (expiresAt instanceof Date && expiresAt.getTime() <= Date.now()) {
        // Suspension expired, treat as active
        req.user.status = "active";
      }
    }
  }

  if (req.user.status !== "active") {
    return res.status(403).json({
      success: false,
      message: "Your account is not active.",
    });
  }

  // Admin recovery and initial registration routes are intentionally separate.
  if (req.user.role !== "admin" && !req.user.phoneVerified) {
    return res.status(403).json({
      success: false,
      message: "Verify and link your phone number before using protected features.",
      code: "PHONE_VERIFICATION_REQUIRED",
    });
  }

  next();
}

export function requireSelf(req, res, next) {
  if (req.user.uid !== req.params.uid) {
    return res.status(403).json({
      success: false,
      message: "You can only modify your own profile.",
    });
  }

  next();
}

/**
 * Self-service account deletion, or an admin deleting any account.
 *
 * Admins must be able to delete users from the admin console; the admin UI
 * calls this same `DELETE /users/:uid` route rather than a separate one.
 */
export function requireSelfOrAdmin(req, res, next) {
  const isSelf = req.user.uid === req.params.uid;
  const isAdmin = req.user.role === "admin";

  if (!isSelf && !isAdmin) {
    return res.status(403).json({
      success: false,
      message: "You can only delete your own account.",
    });
  }

  next();
}

export function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: "You do not have permission to perform this action.",
      });
    }

    next();
  };
}

/**
 * Middleware that requires the authenticated farmer to have
 * verificationStatus === "approved".
 *
 * Must be used after authenticate and requireRole("farmer").
 * Reads the farmer's verification status from Firestore.
 */
export async function requireVerifiedFarmer(req, res, next) {
  try {
    const farmerSnap = await db.collection("farmers").doc(req.user.uid).get();

    if (!farmerSnap.exists) {
      return res.status(403).json({
        success: false,
        message: "Farmer profile not found.",
      });
    }

    const farmerData = farmerSnap.data();
    const verificationStatus = farmerData.verificationStatus || "not_applied";

    if (verificationStatus !== "approved") {
      return res.status(403).json({
        success: false,
        message: "Your account must be verified to perform this action.",
        verificationStatus,
      });
    }

    next();
  } catch (error) {
    console.error("Verification check failed:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to verify account status.",
    });
  }
}
