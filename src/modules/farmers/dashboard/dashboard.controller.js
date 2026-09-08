import { getFarmerDashboard } from "./dashboard.service.js";

export async function getFarmerDashboardController(req, res, next) {
  try {
    const data = await getFarmerDashboard(req.user.uid);

    res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    next(error);
  }
}