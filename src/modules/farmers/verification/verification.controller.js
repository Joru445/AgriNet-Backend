import {
  getFarmerVerification,
  submitFarmerVerification,
} from "./verification.service.js";

/**
 * GET /api/farmers/verification
 *
 * Returns the authenticated farmer's verification status.
 */
export async function getMyVerificationController(req, res, next) {
  try {
    const result = await getFarmerVerification(req.user.uid);
    res.status(200).json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/farmers/verification
 *
 * Submit a verification application.
 * Server determines farmer from authenticated token.
 */
export async function submitVerificationController(req, res, next) {
  try {
    const result = await submitFarmerVerification(req.user.uid);
    res.status(201).json({
      success: true,
      message: "Verification application submitted.",
      data: result,
    });
  } catch (error) {
    next(error);
  }
}
