import {
  getMarketplaceProducts,
  getProductById,
  getFarmerProducts,
  createProduct,
  updateProduct,
  deleteProduct,
  toggleProductAvailability,
  updateProductStock,
  markProductAsAvailable,
  parseMarketplaceFilters,
} from "./product.service.js";

export async function getMarketplaceController(req, res, next) {
  try {
    const pageSize = req.query.limit ? Number(req.query.limit) : undefined;
    const cursor = req.query.cursor || null;

    // parseMarketplaceFilters validates and whitelists each value so
    // arbitrary Firestore fields cannot be queried. It also properly
    // converts string "true"/"false" to booleans for Firestore comparison.
    const filters = parseMarketplaceFilters(req.query);

    const result = await getMarketplaceProducts({ pageSize, cursor, filters });

    res.status(200).json({
      success: true,
      data: result.products,
      cursor: result.cursor,
      hasMore: result.hasMore,
    });
  } catch (error) {
    next(error);
  }
}

export async function getProductByIdController(req, res, next) {
  try {
    const product = await getProductById(req.params.id);

    res.status(200).json({
      success: true,
      data: product,
    });
  } catch (error) {
    next(error);
  }
}

export async function getFarmerProductsController(req, res, next) {
  try {
    const cursor = req.query.cursor || null;
    const limit = req.query.limit ? Number(req.query.limit) : undefined;

    const result = await getFarmerProducts(req.params.farmerId, { cursor, limit });

    res.status(200).json({
      success: true,
      data: result.products,
      cursor: result.cursor,
      hasMore: result.hasMore,
    });
  } catch (error) {
    next(error);
  }
}

export async function createProductController(req, res, next) {
  try {
    const product = await createProduct(req.user.uid, req.body);

    res.status(201).json({
      success: true,
      data: product,
    });
  } catch (error) {
    next(error);
  }
}

export async function updateProductController(req, res, next) {
  try {
    const product = await updateProduct(req.params.id, req.user.uid, req.body);

    res.status(200).json({
      success: true,
      data: product,
    });
  } catch (error) {
    next(error);
  }
}

export async function deleteProductController(req, res, next) {
  try {
    const result = await deleteProduct(req.params.id, req.user.uid);

    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
}

export async function toggleProductAvailabilityController(req, res, next) {
  try {
    const result = await toggleProductAvailability(req.params.id, req.user.uid);

    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
}

export async function updateProductStockController(req, res, next) {
  try {
    const { stock } = req.body;
    const result = await updateProductStock(req.params.id, req.user.uid, stock);

    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
}

export async function markProductAsAvailableController(req, res, next) {
  try {
    const result = await markProductAsAvailable(req.params.id, req.user.uid);

    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
}
