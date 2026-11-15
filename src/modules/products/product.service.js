import { db } from "../../config/firebase.js";
import { createNotificationFireAndForget, getInquiryNotificationId } from "../notifications/notification.service.js";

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
  const vis = farmer.profileVisibility || {};
  return {
    uid: farmer.uid,
    fullname: farmer.fullname || "",
    username: farmer.username || "",
    storeName: farmer.storeName || "",
    profilePicture: farmer.profilePicture || "",
    location: farmer.location && typeof farmer.location === "object" ? {
      ...(() => {
        const lat = Number(farmer.location.lat ?? farmer.location.latitude);
        const lng = Number(farmer.location.lng ?? farmer.location.longitude);
        return {
          ...(Number.isFinite(lat) ? { lat: (vis.location === "public" || vis.address === "public") ? lat : Math.round(lat * 100) / 100 } : {}),
          ...(Number.isFinite(lng) ? { lng: (vis.location === "public" || vis.address === "public") ? lng : Math.round(lng * 100) / 100 } : {}),
          ...(farmer.location.city ? { city: farmer.location.city } : {}),
          ...(farmer.location.province ? { province: farmer.location.province } : {}),
        };
      })(),
    } : null,
    verificationStatus: farmer.verificationStatus || (farmer.verified === true ? "approved" : "not_applied"),
    verified: farmer.verificationStatus ? farmer.verificationStatus === "approved" : farmer.verified === true,
  };
}

// Allowed marketplace filter values — keeps the whitelist tight so
// arbitrary Firestore fields cannot be queried via user input.
const ALLOWED_CATEGORIES = [
  "fruits",
  "vegetables",
  "grains",
  "livestocks",
  "poultry",
  "seafoods",
  "root-crops",
  "herbs",
  "meats",
  "others",
];

const ALLOWED_SELLING_MODES = ["available", "preorder"];

export function parseMarketplaceFilters(query) {
  const filters = {};

  // category — equality filter
  if (query.category) {
    const cat = String(query.category).toLowerCase();
    if (ALLOWED_CATEGORIES.includes(cat)) {
      filters.category = cat;
    }
  }

  // available — boolean filter
  if (query.available !== undefined) {
    const val = String(query.available).toLowerCase();
    if (val === "true" || val === "1") {
      filters.available = true;
    } else if (val === "false" || val === "0") {
      filters.available = false;
    }
  }

  // sellingMode — equality filter
  if (query.sellingMode) {
    const mode = String(query.sellingMode).toLowerCase();
    if (ALLOWED_SELLING_MODES.includes(mode)) {
      filters.sellingMode = mode;
    }
  }

  // minPrice / maxPrice — range filters (applied in-memory; Firestore
  // cannot combine a range with an orderBy on a different field).
  if (query.minPrice !== undefined && query.minPrice !== "") {
    const v = Number(query.minPrice);
    if (Number.isFinite(v) && v >= 0) filters.minPrice = v;
  }
  if (query.maxPrice !== undefined && query.maxPrice !== "") {
    const v = Number(query.maxPrice);
    if (Number.isFinite(v) && v >= 0) filters.maxPrice = v;
  }

  // rating — minimum average rating (in-memory range).
  if (query.rating !== undefined && query.rating !== "") {
    const v = Number(query.rating);
    if (Number.isFinite(v) && v >= 0 && v <= 5) filters.rating = v;
  }

  // search — case-insensitive substring (in-memory; Firestore has no FTS).
  if (query.search && typeof query.search === "string") {
    const s = query.search.trim().slice(0, 120);
    if (s) filters.search = s;
  }

  // location — distance filter (in-memory; needs lat/lng + maxDistance).
  if (query.lat !== undefined && query.lng !== undefined) {
    const lat = Number(query.lat);
    const lng = Number(query.lng);
    if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      filters.lat = lat;
      filters.lng = lng;
      if (query.maxDistance !== undefined) {
        const d = Number(query.maxDistance);
        if (Number.isFinite(d) && d > 0) filters.maxDistance = d;
      }
    }
  }

  // farmerId — equality filter (used by admin/product management)
  if (query.farmerId && typeof query.farmerId === "string") {
    filters.farmerId = query.farmerId;
  }

  // groupId — filter products by group membership (approved members only)
  if (query.groupId && typeof query.groupId === "string") {
    filters.groupId = query.groupId;
  }

  // Keep default relevance cursor-safe. Freshness is the globally indexed
  // signal available to every public listing; richer relevance needs a
  // materialized score/search index rather than browser-side page sorting.
  if (["relevant", "newest", "price-low", "price-high", "rating"].includes(String(query.sort))) {
    filters.sort = String(query.sort);
  }

  return filters;
}

export async function getMarketplaceProducts({ pageSize = DEFAULT_PAGE_SIZE, cursor = null, filters = {} } = {}) {
  const effectiveLimit = Math.min(Math.max(1, pageSize), MAX_PAGE_SIZE);

  const decoded = cursor ? decodeCursor(cursor) : null;
  if (cursor && !decoded) {
    throw createError("Invalid cursor.", 400);
  }

  // Resolve group membership filter: get approved member farmerIds for the group.
  let groupFarmerIds = null;
  if (filters.groupId) {
    const membershipSnap = await db
      .collection("group-memberships")
      .where("groupId", "==", filters.groupId)
      .where("status", "==", "approved")
      .get();

    groupFarmerIds = [...new Set(membershipSnap.docs.map((d) => d.data().userId).filter(Boolean))];
    if (filters.farmerId && groupFarmerIds.includes(filters.farmerId)) {
      groupFarmerIds = null; // farmerId equality already restricts this group member
    } else if (filters.farmerId) {
      return { products: [], cursor: null, hasMore: false };
    }
    if (groupFarmerIds?.length === 0) {
      return { products: [], cursor: null, hasMore: false };
    }
  }

  const sort = filters.sort || "relevant";
  const sortField =
    sort === "price-low" || sort === "price-high"
      ? "price"
      : sort === "rating"
        ? "ratingSummary.average"
        : "createdAt";
  const sortDirection = sort === "price-low" ? "asc" : "desc";

  // Equality filters that Firestore can apply natively alongside the orderBy.
  let ref = db.collection("products");
  if (filters.category) {
    ref = ref.where("category", "==", filters.category);
  }
  if (filters.available !== undefined) {
    ref = ref.where("available", "==", filters.available);
  }
  if (filters.sellingMode) {
    ref = ref.where("sellingMode", "==", filters.sellingMode);
  }
  if (filters.farmerId) {
    ref = ref.where("farmerId", "==", filters.farmerId);
  }

  const baseRef = ref;

  // In-memory filter helpers. These dimensions cannot be expressed as
  // Firestore queries without breaking the chosen sort/pagination, so they
  // are applied after fetching. The fetch loop keeps going until a full page
  // of matching products is collected or the collection is exhausted.
  function toMillis(ts) {
    if (!ts) return NaN;
    if (typeof ts.toMillis === "function") return ts.toMillis();
    if (ts.seconds != null) return ts.seconds * 1000;
    if (ts._seconds != null) return ts._seconds * 1000;
    const d = new Date(ts);
    return isNaN(d.getTime()) ? NaN : d.getTime();
  }

  function isExpired(p) {
    const t = toMillis(p.expiresAt);
    return Number.isFinite(t) && t > 0 && Date.now() >= t;
  }

  function isAvailable(p) {
    if (p.available === false) return false;
    if (p.sellingMode !== "preorder" && Number(p.stock ?? 0) <= 0) return false;
    if (isExpired(p)) return false;
    return true;
  }

  function distanceKm(lat1, lng1, lat2, lng2) {
    const R = 6371;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLng = ((lng2 - lng1) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos((lat1 * Math.PI) / 180) *
        Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLng / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function passesInMemory(p, farmer) {
    if (p.archivedAt) return false;
    if (!filters.showUnavailable && !isAvailable(p)) return false;
    const price = Number(p.price || 0);
    if (filters.minPrice != null && price < filters.minPrice) return false;
    if (filters.maxPrice != null && price > filters.maxPrice) return false;
    if (filters.rating) {
      const r = Number(p.productRating ?? p.ratingSummary?.average ?? 0);
      if (r < filters.rating) return false;
    }
    if (filters.search) {
      const s = String(filters.search).toLowerCase();
      const hay = [p.name, p.category, farmer?.fullname, farmer?.username, farmer?.storeName]
        .map((x) => String(x || "").toLowerCase())
        .join(" ");
      if (!hay.includes(s)) return false;
    }
    if (filters.lat != null && filters.lng != null && filters.maxDistance) {
      const loc = p.farmer?.location || farmer?.location;
      const lat = Number(loc?.lat ?? loc?.latitude);
      const lng = Number(loc?.lng ?? loc?.longitude);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        if (distanceKm(filters.lat, filters.lng, lat, lng) > filters.maxDistance) return false;
      }
    }
    return true;
  }

  const CHUNK = 50;
  const MAX_CHUNKS = 4;

  const collected = []; // { doc, data, farmer }
  let chunkCursor = decoded;
  let exhausted = false;

  for (let i = 0; i < MAX_CHUNKS && collected.length < effectiveLimit && !exhausted; i++) {
    const chunks = groupFarmerIds
      ? Array.from({ length: Math.ceil(groupFarmerIds.length / 30) }, (_, k) =>
          groupFarmerIds.slice(k * 30, (k + 1) * 30),
        )
      : [null];

    const snapshots = await Promise.all(
      chunks.map(async (chunk) => {
        let q = baseRef;
        if (chunk) q = q.where("farmerId", "in", chunk);
        q = q.orderBy(sortField, sortDirection).orderBy("__name__");
        if (chunkCursor) {
          q = q.startAfter(
            sortField === "createdAt"
              ? new Date(chunkCursor.createdAtMs)
              : chunkCursor.createdAtMs,
            chunkCursor.docId,
          );
        }
        return q.limit(CHUNK + 1).get();
      }),
    );

    const allDocs = snapshots.flatMap((s) => s.docs).sort((a, b) => {
      const av =
        sortField === "createdAt"
          ? (serializeTimestamp(a.data().createdAt) ?? 0)
          : sortField === "price"
            ? Number(a.data().price ?? 0)
            : Number(a.data().ratingSummary?.average ?? 0);
      const bv =
        sortField === "createdAt"
          ? (serializeTimestamp(b.data().createdAt) ?? 0)
          : sortField === "price"
            ? Number(b.data().price ?? 0)
            : Number(b.data().ratingSummary?.average ?? 0);
      const delta = sortDirection === "asc" ? av - bv : bv - av;
      return delta || a.id.localeCompare(b.id);
    });

    if (allDocs.length === 0) {
      exhausted = true;
      break;
    }

    const hasMoreInChunk = allDocs.length > CHUNK;
    const pageDocs = allDocs.slice(0, CHUNK);

    const farmerIds = [...new Set(pageDocs.map((d) => d.data().farmerId).filter(Boolean))];
    const farmerMap = await getFarmersByIds(farmerIds);

    for (const doc of pageDocs) {
      const data = doc.data();
      const farmer = farmerMap.get(data.farmerId);
      if (!passesInMemory(data, farmer)) continue;
      collected.push({ doc, data, farmer });
      if (collected.length >= effectiveLimit) break;
    }

    const lastDoc = pageDocs.at(-1);
    if (lastDoc) {
      const lastData = lastDoc.data();
      const cursorValue =
        sortField === "createdAt"
          ? serializeTimestamp(lastData.createdAt)
          : sortField === "price"
            ? Number(lastData.price ?? 0)
            : Number(lastData.ratingSummary?.average ?? 0);
      chunkCursor = { createdAtMs: cursorValue, docId: lastDoc.id };
    }
    if (!hasMoreInChunk) exhausted = true;
  }

  const pageCollected = collected.slice(0, effectiveLimit);
  const moreAvailable = !exhausted && collected.length >= effectiveLimit;

const staleProductIds = pageCollected
    .filter((e) => !e.data.ratingSummary || e.data.ratingSummary.count === 0)
    .map((e) => e.doc.id);
  const liveRatingMap = await getProductReviewSummaries(staleProductIds);

  const enriched = pageCollected.map(({ doc, data, farmer }) => {
    const liveRating = liveRatingMap.get(doc.id);
    const rating =
      liveRating && liveRating.count > 0
        ? liveRating
        : data.ratingSummary?.count > 0
          ? data.ratingSummary
          : {};

    return {
      id: doc.id,
      ...data,
      createdAt: serializeTimestamp(data.createdAt),
      expiresAt: serializeTimestamp(data.expiresAt),
      expectedAvailableDate: serializeTimestamp(data.expectedAvailableDate),
      preOrderDeadline: serializeTimestamp(data.preOrderDeadline),
      farmer: formatFarmer(farmer),
      productRating: Number(rating.average ?? data.productRating ?? 0),
      reviewCount: Number(rating.count ?? data.reviewCount ?? 0),
    };
  });

  let nextCursor = null;
  if (pageCollected.length > 0 && moreAvailable) {
    const last = pageCollected[pageCollected.length - 1].doc;
    const lastData = last.data();
    const cursorValue =
      sortField === "createdAt"
        ? serializeTimestamp(lastData.createdAt)
        : sortField === "price"
          ? Number(lastData.price ?? 0)
          : Number(lastData.ratingSummary?.average ?? 0);
    nextCursor = encodeCursor(cursorValue, last.id);
  }

  return {
    products: enriched,
    cursor: nextCursor,
    hasMore: moreAvailable,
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
    expectedAvailableDate: serializeTimestamp(productData.expectedAvailableDate),
    preOrderDeadline: serializeTimestamp(productData.preOrderDeadline),
    farmer,
    productRating: Number(
      productData.ratingSummary?.average ?? productData.productRating ?? 0,
    ),
    reviewCount: Number(
      productData.ratingSummary?.count ?? productData.reviewCount ?? 0,
    ),
  };
}

export async function getFarmerProducts(farmerId, { cursor = null, limit: pageSize = 100 } = {}) {
  if (!farmerId || typeof farmerId !== "string") {
    throw createError("Invalid farmer ID.", 400);
  }

  pageSize = Math.min(Math.max(Math.floor(pageSize), 1), 100);

  let query = db
    .collection("products")
    .where("farmerId", "==", farmerId)
    .orderBy("createdAt", "desc")
    .limit(pageSize + 1);

  if (cursor) {
    const cursorDoc = await db.collection("products").doc(cursor).get();
    if (cursorDoc.exists) {
      query = query.startAfter(cursorDoc);
    }
  }

  const snapshot = await query.get();

  const hasMore = snapshot.docs.length > pageSize;
  const docs = snapshot.docs.slice(0, pageSize);
  const nextCursor = hasMore ? docs[docs.length - 1].id : null;

  const products = docs.filter((doc) => !doc.data().archivedAt).map((doc) => ({
    id: doc.id,
    ...doc.data(),
    createdAt: serializeTimestamp(doc.data().createdAt),
    expiresAt: serializeTimestamp(doc.data().expiresAt),
    expectedAvailableDate: serializeTimestamp(doc.data().expectedAvailableDate),
    preOrderDeadline: serializeTimestamp(doc.data().preOrderDeadline),
    productRating: Number(
      doc.data().ratingSummary?.average ?? doc.data().productRating ?? 0,
    ),
    reviewCount: Number(
      doc.data().ratingSummary?.count ?? doc.data().reviewCount ?? 0,
    ),
  }));

  return { products, cursor: nextCursor, hasMore };
}

/*
 * ============================================================
 * PRODUCT WRITE OPERATIONS
 * ============================================================
 */

const PRODUCT_CREATE_FIELDS = [
  "name",
  "description",
  "preorderPolicy",
  "preparationLeadHours",
  "category",
  "price",
  "originalPrice",
  "stock",
  "unit",
  "images",
  "available",
  "durationHours",
  "sellingMode",
  "expectedAvailableDate",
  "preOrderDeadline",
  "preOrderLimit",
];

const PRODUCT_UPDATE_FIELDS = [
  "name",
  "description",
  "preorderPolicy",
  "preparationLeadHours",
  "category",
  "price",
  "originalPrice",
  "stock",
  "unit",
  "images",
  "available",
  "durationHours",
  "sellingMode",
  "expectedAvailableDate",
  "preOrderDeadline",
  "preOrderLimit",
];

const PROTECTED_PRODUCT_FIELDS = [
  "farmerId",
  "createdAt",
  "updatedAt",
  "ratingSummary",
  "productRating",
  "reviewCount",
  "reservedQuantity",
  "reservedStock",
  "archivedAt",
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

  if (product.archivedAt) throw createError("This product is archived.", 409);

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

  if (fields.description != null && typeof fields.description !== "string") throw createError("Description must be text", 400);
  fields.description = (fields.description ?? "").trim();
  if (fields.description.length > 2000) throw createError("Description is too long (max 2000 characters)", 400);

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

  // --- Pre-order field validation ---
  const sellingMode = fields.sellingMode === "preorder" ? "preorder" : "available";

  let expectedAvailableDate = null;
  let preOrderDeadline = null;
  let preorderPolicy = null;
  let preparationLeadHours = null;
  let preOrderLimit = null;

  if (sellingMode === "preorder") {
    preorderPolicy = fields.preorderPolicy || "made_to_order";
    if (!["made_to_order", "scheduled_batch", "harvest_estimate"].includes(preorderPolicy)) {
      throw createError("Invalid pre-order scheduling policy", 400);
    }
    const lead = Number(fields.preparationLeadHours ?? 0);
    if (!Number.isFinite(lead) || lead < 0 || lead > 24 * 90) throw createError("Lead time must be between 0 and 2160 hours", 400);
    preparationLeadHours = lead;
    if (preorderPolicy === "made_to_order" && preparationLeadHours <= 0) {
      throw createError("Made-to-order products require preparation time in hours", 400);
    }
    if (fields.expectedAvailableDate) {
      const date = new Date(fields.expectedAvailableDate);
      if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) throw createError("Expected date must be in the future", 400);
      expectedAvailableDate = date;
    }
    if (preorderPolicy !== "made_to_order" && !expectedAvailableDate) throw createError("Scheduled and harvest pre-orders require an expected date", 400);
    if (fields.preOrderDeadline) {
      const date = new Date(fields.preOrderDeadline);
      if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) throw createError("Order cutoff must be in the future", 400);
      if (expectedAvailableDate && date >= expectedAvailableDate) throw createError("Order cutoff must precede expected date", 400);
      preOrderDeadline = date;
    }
    if (preorderPolicy === "scheduled_batch" && !preOrderDeadline) throw createError("Scheduled batches require an order cutoff", 400);
    const limit = Number(fields.preOrderLimit);
    if (!Number.isInteger(limit) || limit <= 0 || limit > 100000) throw createError("Pre-order limit must be a positive whole number", 400);
    preOrderLimit = limit;
  }

  const newRef = db.collection("products").doc();

  const productData = {
    name: fields.name.trim(),
    description: fields.description,
    preorderPolicy,
    preparationLeadHours,
    category: fields.category,
    price,
    originalPrice: fields.originalPrice,
    stock,
    unit: fields.unit,
    farmerId,
    images: fields.images,
    available: fields.available !== false && (sellingMode === "preorder" || stock > 0),
    durationHours: duration.durationHours,
    expiresAt: duration.expiresAt,
    ratingSummary: { average: 0, count: 0 },
    createdAt: new Date(),
    updatedAt: new Date(),
    sellingMode,
    expectedAvailableDate,
    preOrderDeadline,
    preOrderLimit,
    reservedQuantity: sellingMode === "preorder" ? 0 : null,
    reservedStock: 0,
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

  if (fields.description !== undefined) {
    if (typeof fields.description !== "string" || fields.description.length > 2000) throw createError("Description exceeds 2000 characters", 400);
    fields.description = fields.description.trim();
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

  // Resolve the current listing first: several validations below need it, and
  // the expiry logic must distinguish "duration unchanged" from "duration set".
  const currentProduct = await verifyProductOwnership(productId, farmerId);

  if (fields.durationHours !== undefined) {
    const duration = parseDuration(fields.durationHours);

    // Preserve the original expiry when the farmer is only editing other
    // fields. The edit form always echoes the stored duration, so treating
    // every update as a new duration silently renewed every listing.
    const unchangedDuration =
      duration.durationHours != null &&
      Number(currentProduct.durationHours ?? -1) === Number(duration.durationHours);

    fields.durationHours = duration.durationHours;
    fields.expiresAt = unchangedDuration
      ? currentProduct.expiresAt
      : duration.expiresAt;
  }

  // Validate the effective pre-order configuration with the existing listing.
  // Partial edits must not erase capacity or silently alter accepted orders.
  const finalMode = fields.sellingMode ?? currentProduct.sellingMode ?? "available";
  if (finalMode === "preorder") {
    const policy = fields.preorderPolicy ?? currentProduct.preorderPolicy ?? "scheduled_batch";
    if (!["made_to_order", "scheduled_batch", "harvest_estimate"].includes(policy)) throw createError("Invalid pre-order policy", 400);
    const lead = Number(fields.preparationLeadHours ?? currentProduct.preparationLeadHours ?? 0);
    if (!Number.isFinite(lead) || lead < 0 || lead > 2160 || (policy === "made_to_order" && lead <= 0)) throw createError("Made-to-order products require a valid preparation time", 400);
    const parseOptional = (value, changed) => {
      if (!value) return null;
      const date = value instanceof Date ? value : value.toDate?.() ?? new Date(value);
      if (!Number.isFinite(date.getTime()) || (changed && date.getTime() <= Date.now())) {
        throw createError("New pre-order dates must be in the future", 400);
      }
      return date;
    };
    const expected = parseOptional(fields.expectedAvailableDate !== undefined ? fields.expectedAvailableDate : currentProduct.expectedAvailableDate, fields.expectedAvailableDate !== undefined);
    const deadline = parseOptional(fields.preOrderDeadline !== undefined ? fields.preOrderDeadline : currentProduct.preOrderDeadline, fields.preOrderDeadline !== undefined);
    if (policy !== "made_to_order" && !expected) throw createError("An expected ready date is required", 400);
    if (policy === "scheduled_batch" && !deadline) throw createError("A scheduled batch needs an order cutoff", 400);
    if (deadline && expected && deadline >= expected) throw createError("Order cutoff must precede expected ready date", 400);
    const limit = Number(fields.preOrderLimit ?? currentProduct.preOrderLimit);
    if (!Number.isInteger(limit) || limit <= 0 || limit < Number(currentProduct.reservedQuantity ?? 0)) throw createError("Pre-order limit cannot be below committed capacity", 409);
    fields.preorderPolicy = policy;
    fields.preparationLeadHours = lead;
    fields.expectedAvailableDate = policy === "made_to_order" ? null : expected;
    fields.preOrderDeadline = policy === "made_to_order" ? null : deadline;
    fields.preOrderLimit = limit;
  } else if (fields.sellingMode === "available") {
    fields.preorderPolicy = null;
    fields.preparationLeadHours = null;
    fields.expectedAvailableDate = null;
    fields.preOrderDeadline = null;
    fields.preOrderLimit = null;
    fields.reservedQuantity = null;
  }

  fields.updatedAt = new Date();

  const productRef = db.collection("products").doc(productId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(productRef);
    if (!snap.exists) throw createError("Product not found.", 404);
    const product = snap.data();
    if (product.farmerId !== farmerId) throw createError("You do not own this product.", 403);
    if (product.archivedAt) throw createError("Archived products cannot be edited.", 409);
    if (fields.stock !== undefined && fields.stock < Number(product.reservedStock ?? 0)) {
      throw createError("Stock cannot be lower than units reserved for accepted inquiries.", 409);
    }
    if (fields.sellingMode === "available" && product.sellingMode === "preorder" && Number(product.reservedQuantity ?? 0) > 0) {
      throw createError("Pre-orders are still committed to this listing; archive it instead of switching its mode", 409);
    }
    if (fields.sellingMode === "preorder" && Number(product.reservedStock ?? 0) > 0) {
      throw createError("Cannot change selling mode while accepted standard inquiries reserve stock.", 409);
    }
    tx.update(productRef, fields);
  });

  return { id: productId, ...fields };
}

export async function deleteProduct(productId, farmerId) {
  await verifyProductOwnership(productId, farmerId);

  await db.collection("products").doc(productId).update({
    archivedAt: new Date(),
    available: false,
    updatedAt: new Date(),
  });

  return { id: productId, archived: true };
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
  const stockNum = Number(stock);
  if (!Number.isInteger(stockNum) || stockNum < 0) {
    throw createError("Stock must be a non-negative integer.", 400);
  }
  const productRef = db.collection("products").doc(productId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(productRef);
    if (!snap.exists) throw createError("Product not found.", 404);
    const product = snap.data();
    if (product.farmerId !== farmerId) throw createError("You do not own this product.", 403);
    if (product.archivedAt) throw createError("Archived products cannot be edited.", 409);
    if (stockNum < Number(product.reservedStock ?? 0)) {
      throw createError("Stock cannot be lower than units already reserved for accepted inquiries.", 409);
    }
    tx.update(productRef, { stock: stockNum, updatedAt: new Date() });
  });
  return { id: productId, stock: stockNum };
}

export async function markProductAsAvailable(productId, farmerId) {
  const productRef = db.collection("products").doc(productId);

  const result = await db.runTransaction(async (tx) => {
    const productSnap = await tx.get(productRef);

    if (!productSnap.exists) {
      throw createError("Product not found.", 404);
    }

    const product = productSnap.data();

    if (product.farmerId !== farmerId) {
      throw createError("You do not own this product.", 403);
    }

    if (product.sellingMode !== "preorder") {
      throw createError("Only pre-order products can be marked as available.", 400);
    }

    /*
     * Reserved units are already committed to consumers, so they leave the
     * sellable stock when the pre-order flips to "available". Without this,
     * the farmer could sell the reserved capacity again to new buyers, and
     * stock-based availability checks would over-count.
     *
     * This is inside a transaction to prevent race conditions with concurrent
     * confirmProof calls that decrement stock.
     */
    const reservedQuantity = Number(product.reservedQuantity ?? 0);
    if (reservedQuantity > 0) {
      throw createError("This listing has committed pre-orders. Mark each order Ready separately; do not convert the listing.", 409);
    }
    const currentStock = Number(product.stock ?? 0);
    const committedStock = currentStock;

    const updateData = {
      sellingMode: "available",
      expectedAvailableDate: null,
      preOrderDeadline: null,
      preOrderLimit: null,
      preorderPolicy: null,
      preparationLeadHours: null,
      stock: committedStock,
      reservedQuantity: null,
      updatedAt: new Date(),
    };

    tx.update(productRef, updateData);

    return { product, committedStock };
  });

  const { product } = result;

  // --- Notify consumers with reserved pre-orders ---
  try {
    const inquiriesSnap = await db
      .collection("inquiries")
      .where("productId", "==", productId)
      .where("type", "==", "preorder")
      .where("status", "==", "reserved")
      .limit(5000)
      .get();

    for (const inquiryDoc of inquiriesSnap.docs) {
      const inquiry = inquiryDoc.data();
      if (!inquiry.consumerId) continue;

      createNotificationFireAndForget({
        notificationId: getInquiryNotificationId(
          inquiryDoc.id,
          "preorder_available",
          inquiry.consumerId,
        ),
        recipientId: inquiry.consumerId,
        actorId: farmerId,
        type: "inquiry",
        title: "Pre-order Product Available",
        body: `Your pre-order for "${product.name ?? "a product"}" is now available! You can proceed with the transaction.`,
        entityType: "inquiry",
        entityId: inquiryDoc.id,
        data: {
          inquiryId: inquiryDoc.id,
          eventType: "preorder_available",
          productId,
          productName: product.name ?? "Product",
        },
      });
    }
  } catch (err) {
    console.warn("Failed to send pre-order availability notifications:", err);
  }

  return { id: productId, sellingMode: "available" };
}
