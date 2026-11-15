import {
  submitTransactionReview,
  listFarmerReviews,
  getFarmerReviewSummary,
  getInquiryFarmerReview,
  listProductReviews,
  getProductReviewSummaries,
  getInquiryProductReview,
  getProductReviewProofs,
} from "./review.service.js";

function parseLimit(query) {
  const raw = Number(query.limit);
  if (!Number.isFinite(raw) || raw < 1) return 20;
  return Math.min(100, Math.floor(raw));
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
    const limit = parseLimit(req.query);
    const cursor = req.query.cursor || null;
    const result = await listFarmerReviews(req.params.farmerId, { limit, cursor });

    res.status(200).json({
      success: true,
      data: result.items,
      pagination: {
        limit: result.items.length,
        cursor: result.cursor,
        hasMore: result.hasMore,
      },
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
    const limit = parseLimit(req.query);
    const cursor = req.query.cursor || null;
    const result = await listProductReviews(req.params.productId, { limit, cursor });

    res.status(200).json({
      success: true,
      data: result.items,
      pagination: {
        limit: result.items.length,
        cursor: result.cursor,
        hasMore: result.hasMore,
      },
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

export async function getProductReviewProofsController(req, res, next) {
  try {
    const proofs = await getProductReviewProofs(req.params.productId);

    res.status(200).json({
      success: true,
      data: proofs,
    });
  } catch (error) {
    next(error);
  }
}