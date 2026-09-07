import { db } from "../../../config/firebase.js";

export async function setProductAvailability(productId, available) {
  if (!productId) {
    const error = new Error("Product ID is required.");
    error.statusCode = 400;
    error.expose = true;
    throw error;
  }

  if (typeof available !== "boolean") {
    const error = new Error("Availability value must be true or false.");
    error.statusCode = 400;
    error.expose = true;
    throw error;
  }

  const productRef = db.collection("products").doc(productId);

  const productSnapshot = await productRef.get();

  if (!productSnapshot.exists) {
    const error = new Error("Product not found.");
    error.statusCode = 404;
    error.expose = true;
    throw error;
  }

  await productRef.update({
    available,
    updatedAt: new Date(),
  });

  return {
    id: productId,
    available,
  };
}