import {
  listFavorites,
  addFavorite,
  removeFavorite,
  getFavoriteIds,
  checkFavorite,
} from "./favorite.service.js";

export async function listFavoritesController(req, res, next) {
  try {
    const { limit = 20, cursor, type } = req.query;
    const includeTotal = req.query.includeTotal;
    if (type && !["product", "farmer"].includes(type)) {
      return res.status(400).json({ success: false, message: "type must be 'product' or 'farmer'." });
    }
    const result = await listFavorites(req.user.uid, {
      limit: Math.min(100, Math.max(1, Number(limit))),
      cursor: cursor || undefined,
      type: type || undefined,
      includeTotal: includeTotal !== "false" && includeTotal !== "0",
    });

    res.status(200).json({
      success: true,
      data: result.items,
      pagination: {
        total: result.total,
        limit: Number(limit) || 20,
        cursor: result.cursor,
        hasMore: result.hasMore,
        type: type || null,
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function addFavoriteController(req, res, next) {
  try {
    const { type, targetId } = req.body;

    if (!type || !["product", "farmer"].includes(type)) {
      return res.status(400).json({
        success: false,
        message: "type must be 'product' or 'farmer'.",
      });
    }

    if (!targetId) {
      return res.status(400).json({
        success: false,
        message: "targetId is required.",
      });
    }

    const favorite = await addFavorite(req.user.uid, { type, targetId });

    res.status(201).json({ success: true, data: favorite });
  } catch (error) {
    next(error);
  }
}

export async function removeFavoriteController(req, res, next) {
  try {
    const { type, targetId } = req.body;

    if (!type || !["product", "farmer"].includes(type)) {
      return res.status(400).json({
        success: false,
        message: "type must be 'product' or 'farmer'.",
      });
    }

    if (!targetId) {
      return res.status(400).json({
        success: false,
        message: "targetId is required.",
      });
    }

    const removed = await removeFavorite(req.user.uid, { type, targetId });

    res.status(200).json({ success: true, removed });
  } catch (error) {
    next(error);
  }
}

export async function getFavoriteIdsController(req, res, next) {
  try {
    const ids = await getFavoriteIds(req.user.uid);
    res.status(200).json({ success: true, data: ids });
  } catch (error) {
    next(error);
  }
}

export async function checkFavoriteController(req, res, next) {
  try {
    const { type, targetId } = req.query;

    if (!type || !["product", "farmer"].includes(type)) {
      return res.status(400).json({
        success: false,
        message: "type must be 'product' or 'farmer'.",
      });
    }

    if (!targetId) {
      return res.status(400).json({
        success: false,
        message: "targetId is required.",
      });
    }

    const exists = await checkFavorite(req.user.uid, { type, targetId });

    res.status(200).json({ success: true, data: exists });
  } catch (error) {
    next(error);
  }
}
