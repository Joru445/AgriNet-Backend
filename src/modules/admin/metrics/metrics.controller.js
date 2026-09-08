import {
  adminUserGrowth,
  adminProductAnalytics,
  adminTransactionAnalytics,
  adminCategoryDistribution,
} from "./metrics.service.js";

function serializeRange(range) {
  return {
    from: range.from.toISOString(),
    to: range.to.toISOString(),
  };
}

export async function getUserGrowthController(req, res, next) {
  try {
    const data = await adminUserGrowth(req.query);
    data.range = serializeRange(data.range);

    res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
}

export async function getProductAnalyticsController(req, res, next) {
  try {
    const data = await adminProductAnalytics(req.query);
    data.range = serializeRange(data.range);

    res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
}

export async function getTransactionAnalyticsController(req, res, next) {
  try {
    const data = await adminTransactionAnalytics(req.query);
    data.range = serializeRange(data.range);

    res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
}

export async function getCategoryDistributionController(req, res, next) {
  try {
    const data = await adminCategoryDistribution();

    res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
}
