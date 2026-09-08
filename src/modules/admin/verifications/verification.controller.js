import {
  listFarmerVerifications,
  getFarmerVerificationById,
  approveFarmerVerification,
  rejectFarmerVerification,
} from "./verification.service.js";

/**
 * GET /api/admin/farmer-verifications
 *
 * List farmer verification applications with optional status filter.
 */
export async function listVerificationsController(req, res, next) {
  try {
    const { status, limit, cursor } = req.query;

    const result = await listFarmerVerifications({
      status: status || null,
      limit: limit ? parseInt(limit, 10) : 20,
      cursor: cursor || null,
    });

    res.status(200).json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/admin/farmer-verifications/:id
 *
 * Get a specific farmer verification application.
 */
export async function getVerificationController(req, res, next) {
  try {
    const { id } = req.params;
    const result = await getFarmerVerificationById(id);
    res.status(200).json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/admin/farmer-verifications/:id/approve
 *
 * Approve a farmer verification.
 */
export async function approveVerificationController(req, res, next) {
  try {
    const { id } = req.params;
    const result = await approveFarmerVerification(id, req.user.uid);
    res.status(200).json({
      success: true,
      message: "Farmer verification approved.",
      data: result,
    });
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/admin/farmers/:id/reject
 *
 * Reject a farmer verification with a reason.
 */
export async function rejectVerificationController(req, res, next) {
  try {
    const { id } = req.params;
    const { reason } = req.body;

    const result = await rejectFarmerVerification(id, req.user.uid, reason);
    res.status(200).json({
      success: true,
      message: "Farmer verification rejected.",
      data: result,
    });
  } catch (error) {
    next(error);
  }
}
