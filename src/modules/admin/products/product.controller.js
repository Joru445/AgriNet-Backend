import {
  listAdminProducts,
  getAdminProductById,
  setProductAvailability,
} from "./product.service.js";

export async function listProducts(req, res, next) {
  try {
    const {
      page,
      limit,
      search,
      category,
      sellingMode,
      available,
      reported,
      farmerId,
      sortBy,
      sortOrder,
    } = req.query;

    const parsedPage = Math.max(1, Math.floor(Number(page) || 1));
    const parsedLimit = Math.max(1, Math.min(50, Math.floor(Number(limit) || 24)));

    const result = await listAdminProducts({
      page: parsedPage,
      limit: parsedLimit,
      search: search || "",
      category: category || "",
      sellingMode: sellingMode || "",
      available: available || "",
      reported: reported || "",
      farmerId: farmerId || "",
      sortBy: sortBy || "createdAt",
      sortOrder: sortOrder || "desc",
    });

    res.status(200).json({
      success: true,
      data: result.products,
      pagination: {
        total: result.total,
        page: result.page,
        limit: result.limit,
        totalPages: result.totalPages,
        hasMore: result.hasMore,
        isSearchActive: result.isSearchActive || false,
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function getProduct(req, res, next) {
  try {
    const { id } = req.params;

    const product = await getAdminProductById(id);

    res.status(200).json({
      success: true,
      data: product,
    });
  } catch (error) {
    next(error);
  }
}

export async function changeProductAvailability(req, res, next) {
  try {
    const { productId } = req.params;
    const { available } = req.body;

    const updatedProduct = await setProductAvailability(
      productId,
      available,
      req.user.uid,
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
