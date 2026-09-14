import { getFarmers, getFarmerById } from "./farmer.service.js";

const LAT_MIN = -90;
const LAT_MAX = 90;
const LNG_MIN = -180;
const LNG_MAX = 180;
const MAX_DISTANCE_MAX = 10000;

function createError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.expose = statusCode < 500;
  return error;
}

function validateGeoParams({ lat, lng, maxDistance }) {
  if (lat !== undefined) {
    const n = Number(lat);
    if (Number.isNaN(n) || n < LAT_MIN || n > LAT_MAX) {
      throw createError(`Latitude must be between ${LAT_MIN} and ${LAT_MAX}.`, 400);
    }
  }
  if (lng !== undefined) {
    const n = Number(lng);
    if (Number.isNaN(n) || n < LNG_MIN || n > LNG_MAX) {
      throw createError(`Longitude must be between ${LNG_MIN} and ${LNG_MAX}.`, 400);
    }
  }
  if (maxDistance !== undefined) {
    const n = Number(maxDistance);
    if (Number.isNaN(n) || n <= 0 || n > MAX_DISTANCE_MAX) {
      throw createError(`maxDistance must be between 0 and ${MAX_DISTANCE_MAX} km.`, 400);
    }
  }
}

export async function getFarmersController(req, res, next) {
  try {
    const hasProducts = req.query.hasProducts === "true";
    const { lat, lng, maxDistance, cursor } = req.query;
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));

    validateGeoParams({ lat, lng, maxDistance });

    const result = await getFarmers({
      hasProducts,
      lat,
      lng,
      maxDistance,
      cursor: cursor || undefined,
      limit,
    });

    res.status(200).json({
      success: true,
      data: result.farmers,
      pagination: {
        cursor: result.cursor,
        hasMore: result.hasMore,
      },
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
