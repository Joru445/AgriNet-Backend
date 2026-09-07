import { setFarmerVerification } from "./farmer.service.js";

export async function changeFarmerVerification(req, res, next) {
  try {
    const { uid } = req.params;
    const { verified } = req.body;

    const updatedFarmer = await setFarmerVerification(
      uid,
      verified,
      req.user.uid,
    );

    res.status(200).json({
      success: true,
      message: `Farmer verification updated to ${verified}.`,
      farmer: updatedFarmer,
    });
  } catch (error) {
    next(error);
  }
}