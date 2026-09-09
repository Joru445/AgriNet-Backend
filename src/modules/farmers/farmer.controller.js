import { getFarmers, getFarmerById } from "./farmer.service.js";

export async function getFarmersController(req, res, next) {
  try {
    const hasProducts = req.query.hasProducts === "true";
    const farmers = await getFarmers({ hasProducts });

    res.status(200).json({
      success: true,
      data: farmers,
    });
  } catch (error) {
    next(error);
  }
}

export async function getFarmerByIdController(req, res, next) {
  try {
    const requesterUid = req.user?.uid || null;
    const farmer = await getFarmerById(req.params.uid, requesterUid);

    if (!farmer) {
      return res.status(404).json({
        success: false,
        message: "Farmer not found.",
      });
    }

    res.status(200).json({
      success: true,
      data: farmer,
    });
  } catch (error) {
    next(error);
  }
}
