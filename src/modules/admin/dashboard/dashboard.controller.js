import { getDashboardStats } from "./dashboard.service.js";

export async function getDashboardStatsController(req, res, next) {
  try {
    const data = await getDashboardStats();

    res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    next(error);
  }
}
