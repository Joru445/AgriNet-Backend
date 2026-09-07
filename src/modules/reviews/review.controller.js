import { submitTransactionReview } from "./review.service.js";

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