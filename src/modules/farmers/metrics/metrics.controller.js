import {
  farmerInquiryAnalytics,
  farmerProductAnalytics,
} from "./metrics.service.js";

export async function getFarmerInquiryAnalyticsController(req, res, next) {
  try {
    const data = await farmerInquiryAnalytics(req.user.uid, req.query);

    data.range = {
      from: data.range.from.toISOString(),
      to: data.range.to.toISOString(),
    };

    res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
}

export async function getFarmerProductAnalyticsController(req, res, next) {
  try {
    const data = await farmerProductAnalytics(req.user.uid);

    res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
}
