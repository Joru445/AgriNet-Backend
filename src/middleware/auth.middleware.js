import { adminAuth, db } from "../config/firebase.js";
import { assertActiveSession } from "../modules/sessions/session.service.js";

function requiresDeviceSession(req) {
  const path = req.originalUrl.split("?")[0];
  if (!path.startsWith("/api/v1/")) return false;

  // A profile may need to be created immediately after Firebase registration,
  // before there is an account to attach to a device-session registry entry.
  if (req.method === "POST" && path === "/api/v1/users") return false;
  // The session bootstrap endpoint verifies Firebase identity, then creates or
  // restores the server-managed device session.
  if (req.method === "POST" && path === "/api/v1/me/sessions") return false;
  return true;
}

function isProfileBootstrap(req) {
  const path = req.originalUrl.split("?")[0];
  return req.method === "POST" && path === "/api/v1/users";
}

export async function authenticate(req, res, next) {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader?.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "Authentication token is required.",
      });
    }

    const token = authHeader.substring(7);

    if (!token) {
      return res.status(401).json({
        success: false,
        message: "Authentication token is required.",
      });
    }

    const decodedToken = await adminAuth.verifyIdToken(token);

    const userDoc = await db
      .collection("users")
      .doc(decodedToken.uid)
      .get();

    if (!userDoc.exists && !isProfileBootstrap(req)) {
      return res.status(403).json({
        success: false,
        message: "User profile not found.",
      });
    }

    const userData = userDoc.exists ? userDoc.data() : {};

    req.user = {
      uid: decodedToken.uid,
      email: decodedToken.email || userData.email || null,
      role: userData.role || null,
      status: userData.status || "active",
      suspension: userData.suspension || null,
      // The linked Firebase Auth phone number (not users.phone) is proof of OTP.
      // Refreshing an ID token after account linking updates this claim.
      phoneVerified: Boolean(decodedToken.phone_number),
      signInProvider: decodedToken.firebase?.sign_in_provider || "firebase",
    };

    if (requiresDeviceSession(req)) {
      req.deviceSession = await assertActiveSession(
        decodedToken.uid,
        req.headers["x-agrinet-session"],
      );
    }

    next();
  } catch (error) {
    console.error("Authentication failed:", error);

    return res.status(error.statusCode || 401).json({
      success: false,
      code: error.code || "AUTH_INVALID",
      message: error.expose ? error.message : "Invalid or expired authentication token.",
    });
  }
}

// Public profile routes can identify an owner when a valid token is present,
// but remain available to anonymous visitors.
export async function optionalAuthenticate(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) return next();

  try {
    const decodedToken = await adminAuth.verifyIdToken(authHeader.substring(7));
    const userDoc = await db.collection("users").doc(decodedToken.uid).get();
    if (userDoc.exists) {
      const userData = userDoc.data();
      req.user = {
        uid: decodedToken.uid,
        email: decodedToken.email || userData.email || null,
        role: userData.role,
        status: userData.status,
        suspension: userData.suspension || null,
        phoneVerified: Boolean(decodedToken.phone_number),
      };
    }
  } catch {
    // Treat an invalid optional token as anonymous. Protected routes use the
    // strict authenticate middleware above.
  }

  return next();
}
