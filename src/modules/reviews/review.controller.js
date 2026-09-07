import {
  submitTransactionReview,
  listFarmerReviews,
  getFarmerReviewSummary,
  getInquiryFarmerReview,
  listProductReviews,
  getProductReviewSummaries,
  getInquiryProductReview,
} from "./review.service.js";

function parsePagination(query) {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));
  return { page, limit };
}

export async function submitTransactionReviewController(req, res, next) {
  try {
    const result = await submitTransactionReview(req.user.uid, req.body);

    res.status(201).json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
}

export async function listFarmerReviewsController(req, res, next) {
  try {
    const { page, limit } = parsePagination(req.query);
    const reviews = await listFarmerReviews(req.params.farmerId, { page, limit });

    res.status(200).json({
      success: true,
      data: reviews,
    });
  } catch (error) {
    next(error);
  }
}

export async function getFarmerReviewSummaryController(req, res, next) {
  try {
    const summary = await getFarmerReviewSummary(req.params.farmerId);

    res.status(200).json({
      success: true,
      data: summary,
    });
  } catch (error) {
    next(error);
  }
}

export async function getInquiryFarmerReviewController(req, res, next) {
  try {
    const review = await getInquiryFarmerReview(req.params.inquiryId);

    if (!review) {
      return res.status(404).json({
        success: false,
        message: "Farmer review not found.",
      });
    }

    res.status(200).json({
      success: true,
      data: review,
    });
  } catch (error) {
    next(error);
  }
}

export async function listProductReviewsController(req, res, next) {
  try {
    const { page, limit } = parsePagination(req.query);
    const reviews = await listProductReviews(req.params.productId, { page, limit });

    res.status(200).json({
      success: true,
      data: reviews,
    });
  } catch (error) {
    next(error);
  }
}

export async function getProductReviewSummariesController(req, res, next) {
  try {
    const idsParam = req.query.ids;

    if (!idsParam) {
      return res.status(400).json({
        success: false,
        message: "Query parameter 'ids' is required.",
      });
    }

    const ids = idsParam.split(",").filter(Boolean);

    if (ids.length === 0) {
      return res.status(400).json({
        success: false,
        message: "At least one product ID is required.",
      });
    }

    const summaries = await getProductReviewSummaries(ids);

    res.status(200).json({
      success: true,
      data: summaries,
    });
  } catch (error) {
    next(error);
  }
}

export async function getInquiryProductReviewController(req, res, next) {
  try {
    const review = await getInquiryProductReview(req.params.inquiryId);

    if (!review) {
      return res.status(404).json({
        success: false,
        message: "Product review not found.",
      });
    }

    res.status(200).json({
      success: true,
      data: review,
    });
  } catch (error) {
    next(error);
  }
}
