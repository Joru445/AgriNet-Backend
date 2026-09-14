import { db } from "../../../config/firebase.js";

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
  if (!ts) return null;
  if (typeof ts.toMillis === "function") return ts.toMillis();
  if (ts.seconds != null) return ts.seconds * 1000;
  return null;
}

function serializeInquiry(doc) {
  const data = doc.data();
  return {
    id: doc.id,
    conversationId: data.conversationId || "",
    consumerId: data.consumerId || "",
    farmerId: data.farmerId || "",
    productId: data.productId || "",
    quantity: Number(data.quantity || 0),
    status: data.status || "",
    type: data.type || "standard",

    productSnapshot: data.productSnapshot || null,
    consumerSnapshot: data.consumerSnapshot || null,
    farmerSnapshot: data.farmerSnapshot || null,

    proof: data.proof || null,

    createdAt: serializeTimestamp(data.createdAt),
    acceptedAt: serializeTimestamp(data.acceptedAt),
    reservedAt: serializeTimestamp(data.reservedAt),
    ongoingAt: serializeTimestamp(data.ongoingAt),
    completionRequestedAt: serializeTimestamp(data.completionRequestedAt),
    proofSubmittedAt: serializeTimestamp(data.proofSubmittedAt),
    proofRejectedAt: serializeTimestamp(data.proofRejectedAt),
    cancelledAt: serializeTimestamp(data.cancelledAt),
    completedAt: serializeTimestamp(data.completedAt),
    statusUpdatedAt: serializeTimestamp(data.statusUpdatedAt),
  };
}

async function getProductsByIds(ids) {
  if (!ids || ids.length === 0) return new Map();

  const productMap = new Map();

  for (let i = 0; i < ids.length; i += 30) {
    const batch = ids.slice(i, i + 30);
    const snap = await db.collection("products").where("__name__", "in", batch).get();
    snap.forEach((doc) => {
      productMap.set(doc.id, { id: doc.id, ...doc.data() });
    });
  }

  return productMap;
}

async function getUsersByIds(ids) {
  if (!ids || ids.length === 0) return new Map();

  const userMap = new Map();

  for (let i = 0; i < ids.length; i += 30) {
    const batch = ids.slice(i, i + 30);
    const snap = await db.collection("users").where("__name__", "in", batch).get();
    snap.forEach((doc) => {
      userMap.set(doc.id, { uid: doc.id, ...doc.data() });
    });
  }

  return userMap;
}

/*
 * ============================================================
 * LIST TRANSACTIONS (ADMIN)
 * ============================================================
 */

export async function listAdminTransactions({
  page = 1,
  limit: pageSize = 24,
  search = "",
  status = "",
  type = "",
  dateFrom = "",
  dateTo = "",
  sortBy = "createdAt",
  sortOrder = "desc",
} = {}) {
  pageSize = Math.min(Math.max(Math.floor(pageSize), 1), MAX_PAGE_SIZE);
  const offset = (page - 1) * pageSize;

  let query = db.collection("inquiries");
  let countQuery = db.collection("inquiries");

  if (status) {
    query = query.where("status", "==", status);
    countQuery = countQuery.where("status", "==", status);
  }

  if (type === "preorder") {
    query = query.where("type", "==", "preorder");
    countQuery = countQuery.where("type", "==", "preorder");
  } else if (type === "standard") {
    query = query.where("type", "==", "standard");
    countQuery = countQuery.where("type", "==", "standard");
  }

  if (dateFrom) {
    const fromDate = new Date(dateFrom);
    if (!isNaN(fromDate.getTime())) {
      query = query.where("createdAt", ">=", fromDate);
      countQuery = countQuery.where("createdAt", ">=", fromDate);
    }
  }

  if (dateTo) {
    const toDate = new Date(dateTo);
    if (!isNaN(toDate.getTime())) {
      toDate.setHours(23, 59, 59, 999);
      query = query.where("createdAt", "<=", toDate);
      countQuery = countQuery.where("createdAt", "<=", toDate);
    }
  }

  const sortField = sortBy === "statusUpdatedAt" ? "statusUpdatedAt" : "createdAt";
  query = query.orderBy(sortField, sortOrder === "asc" ? "asc" : "desc");
  query = query.orderBy("__name__", "asc");

  const isSearchActive = !!(search && search.trim());
  const fetchSize = isSearchActive ? pageSize * 3 : pageSize;

  const [snapshot, countSnapshot] = await Promise.all([
    query.offset(offset).limit(fetchSize + 1).get(),
    countQuery.count().get(),
  ]);

  const total = countSnapshot.data().count;
  const docs = snapshot.docs.slice(0, pageSize);
  const hasMore = snapshot.docs.length > pageSize;

  const rawInquiries = docs.map((doc) => ({
    id: doc.id,
    ...doc.data(),
  }));

  const productIds = [...new Set(rawInquiries.map((i) => i.productId).filter(Boolean))];
  const userIds = [
    ...new Set([
      ...rawInquiries.map((i) => i.farmerId).filter(Boolean),
      ...rawInquiries.map((i) => i.consumerId).filter(Boolean),
    ]),
  ];

  const [productMap, userMap] = await Promise.all([
    getProductsByIds(productIds),
    getUsersByIds(userIds),
  ]);

  let inquiries = rawInquiries.map((inquiry) => {
    const serialized = serializeInquiry({ id: inquiry.id, data: () => inquiry });

    const product = productMap.get(inquiry.productId) || null;
    const farmer = userMap.get(inquiry.farmerId) || null;
    const consumer = userMap.get(inquiry.consumerId) || null;

    return {
      ...serialized,
      product: product
        ? {
            id: product.id,
            name: product.name || "",
            category: product.category || "",
            price: Number(product.price || 0),
            unit: product.unit || "kg",
            sellingMode: product.sellingMode || "available",
            images: Array.isArray(product.images) ? product.images : [],
            available: product.available !== false,
            expectedAvailableDate: serializeTimestamp(product.expectedAvailableDate),
            preOrderDeadline: serializeTimestamp(product.preOrderDeadline),
            preOrderLimit: product.preOrderLimit != null ? Number(product.preOrderLimit) : null,
            reservedQuantity: product.reservedQuantity != null ? Number(product.reservedQuantity) : null,
          }
        : null,
      farmer: farmer
        ? {
            uid: farmer.uid,
            fullname: farmer.fullname || "",
            username: farmer.username || "",
            profilePicture: farmer.profilePicture || "",
          }
        : null,
      consumer: consumer
        ? {
            uid: consumer.uid,
            fullname: consumer.fullname || "",
            username: consumer.username || "",
            profilePicture: consumer.profilePicture || "",
          }
        : null,
    };
  });

  if (isSearchActive) {
    const searchLower = search.toLowerCase().trim();
    inquiries = inquiries.filter(
      (i) =>
        (i.productSnapshot?.name || "").toLowerCase().includes(searchLower) ||
        (i.farmer?.fullname || "").toLowerCase().includes(searchLower) ||
        (i.farmer?.username || "").toLowerCase().includes(searchLower) ||
        (i.consumer?.fullname || "").toLowerCase().includes(searchLower) ||
        (i.consumer?.username || "").toLowerCase().includes(searchLower) ||
        (i.farmerSnapshot?.fullname || "").toLowerCase().includes(searchLower) ||
        (i.consumerSnapshot?.fullname || "").toLowerCase().includes(searchLower),
    ).slice(0, pageSize);
  }

  return {
    inquiries,
    total,
    page,
    limit: pageSize,
    totalPages: Math.ceil(total / pageSize),
    hasMore,
    isSearchActive,
  };
}

/*
 * ============================================================
 * GET SINGLE TRANSACTION (ADMIN)
 * ============================================================
 */

export async function getAdminTransactionById(inquiryId) {
  if (!inquiryId) {
    throw createError("Inquiry ID is required.", 400);
  }

  const snapshot = await db.collection("inquiries").doc(inquiryId).get();

  if (!snapshot.exists) {
    throw createError("Inquiry not found.", 404);
  }

  const inquiry = serializeInquiry(snapshot);
  const data = snapshot.data();

  const [productMap, userMap] = await Promise.all([
    getProductsByIds(data.productId ? [data.productId] : []),
    getUsersByIds([
      ...(data.farmerId ? [data.farmerId] : []),
      ...(data.consumerId ? [data.consumerId] : []),
    ]),
  ]);

  const product = productMap.get(data.productId) || null;
  const farmer = userMap.get(data.farmerId) || null;
  const consumer = userMap.get(data.consumerId) || null;

  return {
    ...inquiry,
    product: product
      ? {
          id: product.id,
          name: product.name || "",
          category: product.category || "",
          price: Number(product.price || 0),
          unit: product.unit || "kg",
          sellingMode: product.sellingMode || "available",
          images: Array.isArray(product.images) ? product.images : [],
          available: product.available !== false,
          stock: Number(product.stock || 0),
          expectedAvailableDate: serializeTimestamp(product.expectedAvailableDate),
          preOrderDeadline: serializeTimestamp(product.preOrderDeadline),
          preOrderLimit: product.preOrderLimit != null ? Number(product.preOrderLimit) : null,
          reservedQuantity: product.reservedQuantity != null ? Number(product.reservedQuantity) : null,
        }
      : null,
    farmer: farmer
      ? {
          uid: farmer.uid,
          fullname: farmer.fullname || "",
          username: farmer.username || "",
          profilePicture: farmer.profilePicture || "",
        }
      : null,
    consumer: consumer
      ? {
          uid: consumer.uid,
          fullname: consumer.fullname || "",
          username: consumer.username || "",
          profilePicture: consumer.profilePicture || "",
        }
      : null,
  };
}

/*
 * ============================================================
 * GET TRANSACTION SUMMARY (ADMIN)
 * ============================================================
 */

export async function getTransactionSummary() {
  const statuses = [
    "pending",
    "accepted",
    "reserved",
    "ongoing",
    "awaiting_proof",
    "proof_submitted",
    "completed",
    "cancelled",
  ];

  const counts = await Promise.all([
    db.collection("inquiries").count().get(),
    ...statuses.map((s) =>
      db.collection("inquiries").where("status", "==", s).count().get(),
    ),
    db.collection("inquiries").where("type", "==", "preorder").count().get(),
    db.collection("inquiries").where("type", "==", "standard").count().get(),
  ]);

  const total = counts[0].data().count;
  const statusCounts = {};
  statuses.forEach((s, i) => {
    statusCounts[s] = counts[i + 1].data().count;
  });
  const preorderCount = counts[statuses.length + 1].data().count;
  const standardCount = counts[statuses.length + 2].data().count;

  return {
    total,
    statuses: statusCounts,
    types: {
      preorder: preorderCount,
      standard: standardCount,
    },
  };
}
