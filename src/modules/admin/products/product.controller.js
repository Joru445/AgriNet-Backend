import { setProductAvailability } from "./product.service.js";

export async function changeProductAvailability(req, res, next) {
  try {
    const { productId } = req.params;
    const { available } = req.body;

    const updatedProduct = await setProductAvailability(
      productId,
      available,
    );

    res.status(200).json({
      success: true,
      message: `Product availability updated to ${available}.`,
      product: updatedProduct,
    });
  } catch (error) {
    next(error);
  }
}