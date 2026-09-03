import { db } from "../../config/firebase.js";

const MAX_PAGE_SIZE = 50;
const DEFAULT_PAGE_SIZE = 24;

function createError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  if (statusCode < 500) {
    error.expose = true;
  }
  return error;
}

function encodeCursor(createdAtMs, docId) {
  const payload = JSON.stringify({ c: createdAtMs, d: docId });
  return Buffer.from(payload, "utf-8").toString("base64url");
}

function decodeCursor(cursor) {
  if (!cursor || typeof cursor !== "string") return null;

  try {
    const json = Buffer.from(cursor, "base64url").toString("utf-8");
    const parsed = JSON.parse(json);

    if (typeof parsed.c !== "number" || typeof parsed.d !== "string") {
      return null;
    }

    if (!Number.isFinite(parsed.c) || parsed.c < 0) {
      return null;
    }

    return { createdAtMs: parsed.c, docId: parsed.d };
  } catch {
    return null;
  }
}

async function getFarmersByIds(ids) {
  const farmerMap = new Map();
  if (!ids || ids.length === 0) return farmerMap;

  for (let i = 0; i < ids.length; i += 30) {
    const batch = ids.slice(i, i + 30);

    try {
      const snapshot = await db
        .collection("farmers")
        .where("__name__", "in", batch)
        .get();

      snapshot.forEach((doc) => {
        farmerMap.set(doc.id, { uid: doc.id, ...doc.data() });
      });
    } catch {
      // fallback to users collection
    }

    const missingIds = batch.filter((id) => !farmerMap.has(id));
    if (missingIds.length > 0) {
      try {
        const userSnapshot = await db
          .collection("users")
          .where("__name__", "in", missingIds)
          .get();

        userSnapshot.forEach((doc) => {
          farmerMap.set(doc.id, { uid: doc.id, ...doc.data() });
        });
      } catch {
        // skip missing farmers
      }
    }
  }

  return farmerMap;
}

async function getProductReviewSummaries(productIds) {
  const summaries = new Map();
  if (!productIds || productIds.length === 0) return summaries;

  for (let i = 0; i < productIds.length; i += 30) {
    const ids = productIds.slice(i, i + 30);
    if (!ids.length) continue;

    try {
      const snapshot = await db
        .collection("product-reviews")
        .where("productId", "in", ids)
        .get();

      snapshot.forEach((doc) => {
        const review = doc.data();
        const summary = summaries.get(review.productId) ?? {
          total: 0,
          count: 0,
        };
        summary.total += Number(review.rating);
        summary.count += 1;
        summaries.set(review.productId, summary);
      });
    } catch {
      // skip review errors
    }
  }

  for (const [productId, summary] of summaries) {
    summaries.set(productId, {
      average: Number((summary.total / summary.count).toFixed(1)),
      count: summary.count,
    });
  }

  return summaries;
}

function serializeTimestamp(ts) {
  if (!ts) return null;
  if (typeof ts.toMillis === "function") return ts.toMillis();
  if (ts.seconds != null) return ts.seconds * 1000;
  return null;
}

function formatFarmer(farmer) {
  if (!farmer) return null;
  return {
    uid: farmer.uid,
    fullname: farmer.fullname || "",
    username: farmer.username || "",
    storeName: farmer.storeName || "",
    profilePicture: farmer.profilePicture || "",
    location: farmer.location || null,
    verified: farmer.verified === true,
  };
}

export async function getMarketplaceProducts({ pageSize = DEFAULT_PAGE_SIZE, cursor = null } = {}) {
  const effectiveLimit = Math.min(Math.max(1, pageSize), MAX_PAGE_SIZE);

  if (cursor && !decodeCursor(cursor)) {
    throw createError("Invalid cursor.", 400);
  }

  const decoded = decodeCursor(cursor);

  let ref = db
    .collection("products")
    .orderBy("createdAt", "desc")
    .orderBy("__name__");

  if (decoded) {
    // Reconstruct a JS Date from stored milliseconds; Firestore Admin SDK
    // accepts it and converts to a Timestamp for the query.
    const cursorDate = new Date(decoded.createdAtMs);
    ref = ref.startAfter(cursorDate, decoded.docId);
  }

  ref = ref.limit(effectiveLimit);

  const snapshot = await ref.get();

  const products = snapshot.docs.map((d) => ({
    id: d.id,
    ...d.data(),
  }));

  const farmerIds = [
    ...new Set(products.map((p) => p.farmerId).filter(Boolean)),
  ];
  const farmerMap = await getFarmersByIds(farmerIds);

  const staleProductIds = products
    .filter((p) => !p.ratingSummary || p.ratingSummary.count === 0)
    .map((p) => p.id);
  const liveRatingMap = await getProductReviewSummaries(staleProductIds);

  const enriched = products.map((product) => {
    const farmer = farmerMap.get(product.farmerId);
    const liveRating = liveRatingMap.get(product.id);
    const rating =
      liveRating && liveRating.count > 0
        ? liveRating
        : product.ratingSummary?.count > 0
          ? product.ratingSummary
          : {};

    return {
      ...product,
      createdAt: serializeTimestamp(product.createdAt),
      expiresAt: serializeTimestamp(product.expiresAt),
      farmer: formatFarmer(farmer),
      productRating: Number(rating.average ?? product.productRating ?? 0),
      reviewCount: Number(rating.count ?? product.reviewCount ?? 0),
    };
  });

  const lastDoc = snapshot.docs.at(-1);
  let nextCursor = null;
  if (lastDoc && snapshot.docs.length === effectiveLimit) {
    const lastData = lastDoc.data();
    const lastCreatedAtMs = serializeTimestamp(lastData.createdAt);
    nextCursor = encodeCursor(lastCreatedAtMs, lastDoc.id);
  }

  return {
    products: enriched,
    cursor: nextCursor,
    hasMore: snapshot.docs.length === effectiveLimit,
  };
}

export async function getProductById(productId) {
  if (!productId || typeof productId !== "string") {
    throw createError("Invalid product ID.", 400);
  }

  const snapshot = await db.collection("products").doc(productId).get();

  if (!snapshot.exists) {
    throw createError("Product not found.", 404);
  }

  const productData = { id: snapshot.id, ...snapshot.data() };

  let farmer = null;
  if (productData.farmerId) {
    const farmerMap = await getFarmersByIds([productData.farmerId]);
    farmer = formatFarmer(farmerMap.get(productData.farmerId));
  }

  return {
    ...productData,
    createdAt: serializeTimestamp(productData.createdAt),
    expiresAt: serializeTimestamp(productData.expiresAt),
    farmer,
    productRating: Number(
      productData.ratingSummary?.average ?? productData.productRating ?? 0,
    ),
    reviewCount: Number(
      productData.ratingSummary?.count ?? productData.reviewCount ?? 0,
    ),
  };
}

export async function getFarmerProducts(farmerId) {
  if (!farmerId || typeof farmerId !== "string") {
    throw createError("Invalid farmer ID.", 400);
  }

  const snapshot = await db
    .collection("products")
    .where("farmerId", "==", farmerId)
    .orderBy("createdAt", "desc")
    .get();

  return snapshot.docs.map((doc) => ({
    id: doc.id,
    ...doc.data(),
    createdAt: serializeTimestamp(doc.data().createdAt),
    expiresAt: serializeTimestamp(doc.data().expiresAt),
    productRating: Number(
      doc.data().ratingSummary?.average ?? doc.data().productRating ?? 0,
    ),
    reviewCount: Number(
      doc.data().ratingSummary?.count ?? doc.data().reviewCount ?? 0,
    ),
  }));
}

/*
 * ============================================================
 * PRODUCT WRITE OPERATIONS
 * ============================================================
 */

const PRODUCT_CREATE_FIELDS = [
  "name",
  "category",
  "price",
  "originalPrice",
  "stock",
  "unit",
  "images",
  "available",
  "durationHours",
];

const PRODUCT_UPDATE_FIELDS = [
  "name",
  "category",
  "price",
  "originalPrice",
  "stock",
  "unit",
  "images",
  "available",
  "durationHours",
];

const PROTECTED_PRODUCT_FIELDS = [
  "farmerId",
  "createdAt",
  "updatedAt",
  "ratingSummary",
  "productRating",
  "reviewCount",
];

function sanitizeProductData(data, fields) {
  const result = {};
  for (const field of fields) {
    if (data[field] !== undefined) {
      result[field] = data[field];
    }
  }
  return result;
}

function rejectProtectedFields(data) {
  for (const field of PROTECTED_PRODUCT_FIELDS) {
    if (data[field] !== undefined) {
      throw createError(`Cannot set field "${field}".`, 400);
    }
  }
}

async function verifyProductOwnership(productId, farmerId) {
  if (!productId || typeof productId !== "string") {
    throw createError("Invalid product ID.", 400);
  }

  const snapshot = await db.collection("products").doc(productId).get();

  if (!snapshot.exists) {
    throw createError("Product not found.", 404);
  }

  const product = snapshot.data();

  if (product.farmerId !== farmerId) {
    throw createError("You do not own this product.", 403);
  }

  return { id: snapshot.id, ...product };
}

function parseDuration(durationHours) {
  if (
    durationHours === "" ||
    durationHours == null ||
    isNaN(Number(durationHours)) ||
    Number(durationHours) <= 0
  ) {
    return { durationHours: null, expiresAt: null };
  }

  const hours = Number(durationHours);
  return {
    durationHours: hours,
    expiresAt: new Date(Date.now() + hours * 3600 * 1000),
  };
}

export async function createProduct(farmerId, data) {
  rejectProtectedFields(data);

  const fields = sanitizeProductData(data, PRODUCT_CREATE_FIELDS);

  if (!fields.name || typeof fields.name !== "string" || !fields.name.trim()) {
    throw createError("Product name is required.", 400);
  }

  if (!fields.category || typeof fields.category !== "string") {
    throw createError("Product category is required.", 400);
  }

  const price = Number(fields.price);
  if (isNaN(price) || price <= 0) {
    throw createError("A valid selling price is required.", 400);
  }

  const stock = Number(fields.stock);
  if (isNaN(stock) || stock < 0 || !Number.isInteger(stock)) {
    throw createError("Stock must be a non-negative integer.", 400);
  }

  if (fields.originalPrice !== undefined && fields.originalPrice !== null && fields.originalPrice !== "") {
    const origPrice = Number(fields.originalPrice);
    if (isNaN(origPrice) || origPrice <= 0) {
      throw createError("Original price must be a positive number.", 400);
    }
    fields.originalPrice = origPrice;
  } else {
    fields.originalPrice = null;
  }

  if (!fields.unit || typeof fields.unit !== "string") {
    throw createError("Product unit is required.", 400);
  }

  if (!Array.isArray(fields.images) || fields.images.length === 0) {
    throw createError("At least one product image is required.", 400);
  }

  const duration = parseDuration(fields.durationHours);

  const newRef = db.collection("products").doc();

  const productData = {
    name: fields.name.trim(),
    category: fields.category,
    price,
    originalPrice: fields.originalPrice,
    stock,
    unit: fields.unit,
    farmerId,
    images: fields.images,
    available: fields.available !== false,
    durationHours: duration.durationHours,
    expiresAt: duration.expiresAt,
    ratingSummary: { average: 0, count: 0 },
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  await newRef.set(productData);

  return {
    id: newRef.id,
    ...productData,
  };
}

export async function updateProduct(productId, farmerId, data) {
  rejectProtectedFields(data);

  await verifyProductOwnership(productId, farmerId);

  const fields = sanitizeProductData(data, PRODUCT_UPDATE_FIELDS);

  if (Object.keys(fields).length === 0) {
    throw createError("No valid fields to update.", 400);
  }

  if (fields.name !== undefined && (typeof fields.name !== "string" || !fields.name.trim())) {
    throw createError("Product name cannot be empty.", 400);
  }

  if (fields.price !== undefined) {
    const price = Number(fields.price);
    if (isNaN(price) || price <= 0) {
      throw createError("A valid selling price is required.", 400);
    }
    fields.price = price;
  }

  if (fields.stock !== undefined) {
    const stock = Number(fields.stock);
    if (isNaN(stock) || stock < 0 || !Number.isInteger(stock)) {
      throw createError("Stock must be a non-negative integer.", 400);
    }
    fields.stock = stock;
  }

  if (fields.originalPrice !== undefined) {
    if (fields.originalPrice === "" || fields.originalPrice == null) {
      fields.originalPrice = null;
    } else {
      const origPrice = Number(fields.originalPrice);
      if (isNaN(origPrice) || origPrice <= 0) {
        throw createError("Original price must be a positive number.", 400);
      }
      fields.originalPrice = origPrice;
    }
  }

  if (fields.durationHours !== undefined) {
    const duration = parseDuration(fields.durationHours);
    fields.durationHours = duration.durationHours;
    fields.expiresAt = duration.expiresAt;
  }

  fields.updatedAt = new Date();

  await db.collection("products").doc(productId).update(fields);

  return { id: productId, ...fields };
}

export async function deleteProduct(productId, farmerId) {
  await verifyProductOwnership(productId, farmerId);

  await db.collection("products").doc(productId).delete();

  return { id: productId };
}

export async function toggleProductAvailability(productId, farmerId) {
  const product = await verifyProductOwnership(productId, farmerId);

  const newAvailable = product.available === false;

  await db.collection("products").doc(productId).update({
    available: newAvailable,
    updatedAt: new Date(),
  });

  return { id: productId, available: newAvailable };
}

export async function updateProductStock(productId, farmerId, stock) {
  await verifyProductOwnership(productId, farmerId);

  const stockNum = Number(stock);
  if (isNaN(stockNum) || stockNum < 0 || !Number.isInteger(stockNum)) {
    throw createError("Stock must be a non-negative integer.", 400);
  }

  await db.collection("products").doc(productId).update({
    stock: stockNum,
    updatedAt: new Date(),
  });

  return { id: productId, stock: stockNum };
}
