import { adminAuth, db } from "../config/firebase.js";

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

    if (!userDoc.exists) {
      return res.status(403).json({
        success: false,
        message: "User profile not found.",
      });
    }

    const userData = userDoc.data();

    req.user = {
      uid: decodedToken.uid,
      email: decodedToken.email || userData.email || null,
      role: userData.role,
      status: userData.status,
      suspension: userData.suspension || null,
      // The linked Firebase Auth phone number (not users.phone) is proof of OTP.
      // Refreshing an ID token after account linking updates this claim.
      phoneVerified: Boolean(decodedToken.phone_number),
    };

    next();
  } catch (error) {
    console.error("Authentication failed:", error);

    return res.status(401).json({
      success: false,
      message: "Invalid or expired authentication token.",
    });
  }
}