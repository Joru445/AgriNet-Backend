import { db } from "../../../config/firebase.js";
import { createAuditLog } from "../audit/audit.service.js";

const MAX_PAGE_SIZE = 50;

function createError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  if (statusCode < 500) {
    error.expose = true;
  }
  return error;
}

function serializeTimestamp(ts) {
  return ts?.toDate?.() ?? ts ?? null;
}

function sanitizeProductData(data) {
  return {
    id: data.id || null,
    name: data.name || "",
    category: data.category || "",
    price: Number(data.price || 0),
    originalPrice: data.originalPrice != null ? Number(data.originalPrice) : null,
    stock: Number(data.stock || 0),
    unit: data.unit || "kg",
    images: Array.isArray(data.images) ? data.images : [],
    available: data.available !== false,

    sellingMode: data.sellingMode || "available",
    expectedAvailableDate: serializeTimestamp(data.expectedAvailableDate),
    preOrderDeadline: serializeTimestamp(data.preOrderDeadline),
    preOrderLimit: data.preOrderLimit != null ? Number(data.preOrderLimit) : null,
    reservedQuantity: data.reservedQuantity != null ? Number(data.reservedQuantity) : null,

    durationHours: data.durationHours != null ? Number(data.durationHours) : null,
    expiresAt: serializeTimestamp(data.expiresAt),

    ratingSummary: data.ratingSummary || { average: 0, count: 0 },
    productRating: Number(data.productRating || 0),
    reviewCount: Number(data.reviewCount || 0),

    farmerId: data.farmerId || "",
    createdAt: serializeTimestamp(data.createdAt),
    updatedAt: serializeTimestamp(data.updatedAt),
  };
}

function formatFarmer(farmer) {
  if (!farmer) return null;
  return {
    uid: farmer.uid || farmer.id || "",
    fullname: farmer.fullname || "",
    username: farmer.username || "",
    profilePicture: farmer.profilePicture || "",
    location: farmer.location || null,
  };
}

async function getFarmersByIds(ids) {
  if (!ids || ids.length === 0) return new Map();

  const farmerMap = new Map();

  for (let i = 0; i < ids.length; i += 30) {
    const batch = ids.slice(i, i + 30);
    const [farmerSnap, userSnap] = await Promise.all([
      db.collection("farmers").where("__name__", "in", batch).get(),
      db.collection("users").where("__name__", "in", batch).get(),
    ]);

    farmerSnap.forEach((doc) => {
      farmerMap.set(doc.id, { uid: doc.id, ...doc.data() });
    });

    userSnap.forEach((doc) => {
      if (!farmerMap.has(doc.id)) {
        farmerMap.set(doc.id, { uid: doc.id, ...doc.data() });
      }
    });
  }

  return farmerMap;
}

async function getProductReviewSummaries(productIds) {
  if (!productIds || productIds.length === 0) return new Map();

  const reviewMap = new Map();

  for (let i = 0; i < productIds.length; i += 30) {
    const batch = productIds.slice(i, i + 30);
    const reviewsSnap = await db
      .collection("product-reviews")
      .where("productId", "in", batch)
      .get();

    const reviewsByProduct = {};
    reviewsSnap.forEach((doc) => {
      const data = doc.data();
      const pid = data.productId;
      if (!reviewsByProduct[pid]) {
        reviewsByProduct[pid] = { total: 0, count: 0 };
      }
      reviewsByProduct[pid].total += Number(data.rating || 0);
      reviewsByProduct[pid].count += 1;
    });

    for (const pid of batch) {
      const r = reviewsByProduct[pid];
      if (r && r.count > 0) {
        reviewMap.set(pid, { average: r.total / r.count, count: r.count });
      } else {
        reviewMap.set(pid, { average: 0, count: 0 });
      }
    }
  }

  return reviewMap;
}

async function getReportCountsByProductIds(productIds) {
  if (!productIds || productIds.length === 0) return new Map();

  const reportMap = new Map();

  for (let i = 0; i < productIds.length; i += 30) {
    const batch = productIds.slice(i, i + 30);
    const reportsSnap = await db
      .collection("reports")
      .where("targetType", "==", "product")
      .where("targetId", "in", batch)
      .get();

    const counts = {};
    const latestStatuses = {};
    const pendingCounts = {};

    reportsSnap.forEach((doc) => {
      const data = doc.data();
      const tid = data.targetId;
      counts[tid] = (counts[tid] || 0) + 1;

      if (data.status === "pending") {
        pendingCounts[tid] = (pendingCounts[tid] || 0) + 1;
      }

      if (!latestStatuses[tid] || (data.updatedAt && data.updatedAt > latestStatuses[tid].updatedAt)) {
        latestStatuses[tid] = { status: data.status, updatedAt: data.updatedAt };
      }
    });

    for (const pid of batch) {
      reportMap.set(pid, {
        totalReports: counts[pid] || 0,
        pendingReports: pendingCounts[pid] || 0,
        latestReportStatus: latestStatuses[pid]?.status || null,
      });
    }
  }

  return reportMap;
}

/*
 * ============================================================
 * LIST ALL PRODUCTS (ADMIN)
 * ============================================================
 */

export async function listAdminProducts({
  page = 1,
  limit: pageSize = 24,
  search = "",
  category = "",
  sellingMode = "",
  available = "",
  reported = "",
  farmerId = "",
  sortBy = "createdAt",
  sortOrder = "desc",
} = {}) {
  pageSize = Math.min(Math.max(Math.floor(pageSize), 1), MAX_PAGE_SIZE);
  const offset = (page - 1) * pageSize;
  const hasClientFilter = !!(search?.trim() || reported);

  let query = db.collection("products");
  let countQuery = db.collection("products");

  if (category) {
    query = query.where("category", "==", category);
    countQuery = countQuery.where("category", "==", category);
  }

  if (sellingMode === "preorder") {
    query = query.where("sellingMode", "==", "preorder");
    countQuery = countQuery.where("sellingMode", "==", "preorder");
  } else if (sellingMode === "available") {
    query = query.where("sellingMode", "==", "available");
    countQuery = countQuery.where("sellingMode", "==", "available");
  }

  if (available === "true") {
    query = query.where("available", "==", true);
    countQuery = countQuery.where("available", "==", true);
  } else if (available === "false") {
    query = query.where("available", "==", false);
    countQuery = countQuery.where("available", "==", false);
  }

  if (farmerId) {
    query = query.where("farmerId", "==", farmerId);
    countQuery = countQuery.where("farmerId", "==", farmerId);
  }

  const sortField = sortBy === "price" ? "price" : sortBy === "name" ? "name" : "createdAt";
  query = query.orderBy(sortField, sortOrder === "asc" ? "asc" : "desc");
  query = query.orderBy("__name__", "asc");

  // When search or reported filters are active, fetch extra documents
  // so the page is still full after client-side filtering.
  const fetchSize = hasClientFilter ? pageSize * 3 : pageSize;

  const [snapshot, countSnapshot] = await Promise.all([
    query.offset(offset).limit(fetchSize + 1).get(),
    countQuery.count().get(),
  ]);

  const total = countSnapshot.data().count;
  const docs = snapshot.docs.slice(0, fetchSize);
  const hasMore = snapshot.docs.length > fetchSize;

  const rawProducts = docs.map((doc) => ({
    id: doc.id,
    ...doc.data(),
  }));

  const farmerIds = [...new Set(rawProducts.map((p) => p.farmerId).filter(Boolean))];
  const productIds = rawProducts.map((p) => p.id);

  const [farmerMap, reviewMap, reportMap] = await Promise.all([
    getFarmersByIds(farmerIds),
    getProductReviewSummaries(productIds),
    getReportCountsByProductIds(productIds),
  ]);

  let products = rawProducts.map((p) => {
    const sanitized = sanitizeProductData(p);
    const farmer = farmerMap.get(p.farmerId) || null;
    const review = reviewMap.get(p.id) || { average: 0, count: 0 };
    const report = reportMap.get(p.id) || { totalReports: 0, pendingReports: 0, latestReportStatus: null };

    return {
      ...sanitized,
      farmer: formatFarmer(farmer),
      ratingSummary: review,
      ...report,
    };
  });

  if (search && search.trim()) {
    const searchLower = search.toLowerCase().trim();
    products = products.filter(
      (p) =>
        p.name.toLowerCase().includes(searchLower) ||
        (p.farmer?.fullname || "").toLowerCase().includes(searchLower) ||
        (p.farmer?.username || "").toLowerCase().includes(searchLower),
    );
  }

  if (reported === "true") {
    products = products.filter((p) => p.totalReports > 0);
  } else if (reported === "false") {
    products = products.filter((p) => p.totalReports === 0);
  }

  products = products.slice(0, pageSize);

  return {
    products,
    total,
    page,
    limit: pageSize,
    totalPages: Math.ceil(total / pageSize),
    hasMore,
    isSearchActive: hasClientFilter,
  };
}

/*
 * ============================================================
 * GET SINGLE PRODUCT (ADMIN)
 * ============================================================
 */

export async function getAdminProductById(productId) {
  if (!productId) {
    throw createError("Product ID is required.", 400);
  }

  const productSnapshot = await db.collection("products").doc(productId).get();

  if (!productSnapshot.exists) {
    throw createError("Product not found.", 404);
  }

  const rawData = { id: productSnapshot.id, ...productSnapshot.data() };
  const product = sanitizeProductData(rawData);

  const [farmerMap, reviewMap, reportsSnap] = await Promise.all([
    getFarmersByIds(product.farmerId ? [product.farmerId] : []),
    getProductReviewSummaries([productId]),
    db
      .collection("reports")
      .where("targetType", "==", "product")
      .where("targetId", "==", productId)
      .orderBy("createdAt", "desc")
      .limit(20)
      .get(),
  ]);

  const farmer = farmerMap.get(product.farmerId) || null;
  const review = reviewMap.get(productId) || { average: 0, count: 0 };

  const reports = reportsSnap.docs.map((doc) => {
    const data = doc.data();
    return {
      id: doc.id,
      reporterId: data.reporterId || "",
      reporterName: data.reporterName || "",
      reason: data.reason || "",
      description: data.description || "",
      priority: data.priority || "low",
      status: data.status || "pending",
      createdAt: serializeTimestamp(data.createdAt),
      updatedAt: serializeTimestamp(data.updatedAt),
    };
  });

  const pendingReports = reports.filter((r) => r.status === "pending").length;
  const resolvedReports = reports.filter((r) => r.status === "resolved" || r.status === "dismissed").length;

  return {
    ...product,
    farmer: formatFarmer(farmer),
    ratingSummary: review,
    reports,
    totalReports: reports.length,
    pendingReports,
    resolvedReports,
  };
}

/*
 * ============================================================
 * TOGGLE PRODUCT AVAILABILITY (ADMIN)
 * ============================================================
 */

export async function setProductAvailability(productId, available, adminUid = null) {
  if (!productId) {
    throw createError("Product ID is required.", 400);
  }

  if (typeof available !== "boolean") {
    throw createError("Availability value must be true or false.", 400);
  }

  const productRef = db.collection("products").doc(productId);

  const productSnapshot = await productRef.get();

  if (!productSnapshot.exists) {
    throw createError("Product not found.", 404);
  }

  await productRef.update({
    available,
    updatedAt: new Date(),
  });

  if (adminUid) {
    createAuditLog({
      adminId: adminUid,
      action: available ? "product_re_enabled" : "product_disabled",
      targetType: "product",
      targetId: productId,
      metadata: { previousAvailable: productSnapshot.data().available },
    });
  }

  return {
    id: productId,
    available,
  };
}
