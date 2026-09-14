import { db } from "../../../config/firebase.js";
import { createAuditLog } from "../audit/audit.service.js";

const REPORT_STATUSES = ["pending", "reviewing", "resolved", "dismissed"];

const TARGET_TYPES = new Set(["user", "profile", "product", "review", "inquiry", "store", "message"]);

const VALID_TRANSITIONS = {
  pending: ["reviewing", "resolved", "dismissed"],
  reviewing: ["resolved", "dismissed"],
  resolved: [],
  dismissed: [],
};

const COMMENT_MAX_LENGTH = 2000;
const RATE_LIMIT = 5;
const RATE_WINDOW_MS = 24 * 60 * 60 * 1000;

function createError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  if (statusCode < 500) {
    error.expose = true;
  }
  return error;
}

function getReportPriority(reason = "") {
  const r = reason.toLowerCase();
  if (r.includes("human trafficking") || r.includes("exploitation") || r.includes("scam") || r.includes("fraud")) {
    return "critical";
  }
  if (r.includes("bullying") || r.includes("harassment") || r.includes("prohibited") || r.includes("fake")) {
    return "high";
  }
  if (r.includes("inappropriate") || r.includes("spam") || r.includes("impersonation")) {
    return "medium";
  }
  return "low";
}

function serializeTimestamp(ts) {
  return ts?.toDate?.() ?? ts ?? null;
}

/*
 * ============================================================
 * UPDATE REPORT STATUS (ADMIN)
 * ============================================================
 */

export async function updateReportStatus(reportId, status, requesterUid, adminNotes = "") {
  if (!reportId) {
    throw createError("Report ID is required.", 400);
  }

  if (!REPORT_STATUSES.includes(status)) {
    throw createError("Invalid report status.", 400);
  }

  const reportRef = db.collection("reports").doc(reportId);
  const reportSnapshot = await reportRef.get();

  if (!reportSnapshot.exists) {
    throw createError("Report not found.", 404);
  }

  const currentStatus = reportSnapshot.data().status;

  const allowed = VALID_TRANSITIONS[currentStatus] || [];
  if (!allowed.includes(status)) {
    throw createError(
      `Cannot transition from "${currentStatus}" to "${status}".`,
      400,
    );
  }

  const updateData = {
    status,
    updatedAt: new Date(),
  };

  if (typeof adminNotes === "string" && adminNotes.trim()) {
    updateData.adminNotes = adminNotes.trim();
  }

  if (status === "resolved" || status === "dismissed") {
    updateData.resolvedAt = new Date();
    updateData.resolvedBy = requesterUid;
  }

  await reportRef.update(updateData);

  const actionMap = {
    reviewing: "report_under_review",
    resolved: "report_resolved",
    dismissed: "report_dismissed",
  };

  createAuditLog({
    adminId: requesterUid,
    action: actionMap[status] || `report_${status}`,
    targetType: "report",
    targetId: reportId,
    metadata: { previousStatus: currentStatus, newStatus: status },
  });

  return {
    id: reportId,
    ...reportSnapshot.data(),
    ...updateData,
    createdAt: serializeTimestamp(reportSnapshot.data().createdAt),
    updatedAt: updateData.updatedAt,
    resolvedAt: updateData.resolvedAt || null,
  };
}

/*
 * ============================================================
 * CREATE REPORT (USER)
 * ============================================================
 */

export async function createReport(actorUid, data = {}) {
  const {
    reportedUserId,
    reportedUserName = "",
    reportedUserUsername = "",
    reportedUserRole = "",
    reportedUserEmail = "",
    targetType = "user",
    targetId = null,
    targetTitle = "",
    reason,
    description = "",
    evidenceUrl = null,
    evidencePublicId = null,
  } = data;

  if (!reportedUserId || typeof reportedUserId !== "string") {
    throw createError("Reported user UID is required.", 400);
  }

  if (!reason || typeof reason !== "string" || !reason.trim()) {
    throw createError("Report reason is required.", 400);
  }

  if (targetType && !TARGET_TYPES.has(targetType)) {
    throw createError("Invalid target type.", 400);
  }

  if (actorUid === reportedUserId) {
    throw createError("You cannot report yourself.", 400);
  }

  /*
   * Reporter identity is derived server-side from the verified user document
   * so the report's provenance cannot be forged by the client.
   */
  const reporterSnap = await db.collection("users").doc(actorUid).get();
  const reporter = reporterSnap.exists ? reporterSnap.data() : {};

  const reporterName = reporter.fullname || "";
  const reporterUsername = reporter.username || "";
  const reporterEmail = reporter.email || "";
  const reporterRole = reporter.role || "";

  if (description && description.length > COMMENT_MAX_LENGTH) {
    throw createError(`Description must be at most ${COMMENT_MAX_LENGTH} characters.`, 400);
  }

  // Rate limit: max 5 reports in 24 hours
  const oneDayAgo = new Date(Date.now() - RATE_WINDOW_MS);
  const userReportsSnap = await db
    .collection("reports")
    .where("reporterId", "==", actorUid)
    .where("createdAt", ">=", oneDayAgo)
    .get();

  if (userReportsSnap.size >= RATE_LIMIT) {
    throw createError("You have reached the limit of 5 reports in a 24-hour period. Please try again later.", 429);
  }

  // Duplicate check: look for active reports on the same target
  const activeSnap = await db
    .collection("reports")
    .where("reporterId", "==", actorUid)
    .limit(100)
    .get();

  const targetMatch = targetId || reportedUserId;
  const duplicate = activeSnap.docs.find((doc) => {
    const r = doc.data();
    if (r.status !== "pending" && r.status !== "reviewing") return false;
    if (r.targetId && r.targetId === targetMatch) return true;
    if (r.reportedUserId === reportedUserId) {
      if (targetType === "user" || targetType === "profile" || r.targetType === "user" || r.targetType === "profile") {
        return true;
      }
    }
    return false;
  });

  if (duplicate) {
    throw createError(
      "You have already submitted a report for this item. Our moderation team is currently reviewing it and will contact you if needed.",
      409,
    );
  }

  const priority = getReportPriority(reason);
  const now = new Date();

  const reportData = {
    reporterId: actorUid,
    reporterName: reporterName || null,
    reporterUsername: reporterUsername || null,
    reporterEmail: reporterEmail || null,
    reporterRole: reporterRole || null,

    reportedUserId,
    reportedUserName: reportedUserName || null,
    reportedUserUsername: reportedUserUsername || null,
    reportedUserRole: reportedUserRole || null,
    reportedUserEmail: reportedUserEmail || null,

    targetType: targetType || "user",
    targetId: targetId || null,
    targetTitle: targetTitle || null,

    reason: reason.trim(),
    description: (description || "").trim(),
    priority,

    evidenceUrl: evidenceUrl || null,
    evidencePublicId: evidencePublicId || null,

    status: "pending",
    adminNotes: null,

    createdAt: now,
    updatedAt: now,

    resolvedAt: null,
    resolvedBy: null,
  };

  const reportRef = await db.collection("reports").add(reportData);

  return {
    id: reportRef.id,
    ...reportData,
  };
}

/*
 * ============================================================
 * GET USER'S OWN REPORTS
 * ============================================================
 */

export async function getUserReports(actorUid, { page = 1, limit: pageSize = 20, status = null, targetId = null } = {}) {
  const offset = (page - 1) * pageSize;

  let query = db
    .collection("reports")
    .where("reporterId", "==", actorUid);
  let countQuery = db
    .collection("reports")
    .where("reporterId", "==", actorUid);

  if (status && REPORT_STATUSES.includes(status)) {
    query = query.where("status", "==", status);
    countQuery = countQuery.where("status", "==", status);
  }

  if (targetId && typeof targetId === "string") {
    query = query.where("targetId", "==", targetId);
    countQuery = countQuery.where("targetId", "==", targetId);
  }

  const [snapshot, countSnapshot] = await Promise.all([
    query.orderBy("createdAt", "desc").offset(offset).limit(pageSize).get(),
    countQuery.count().get(),
  ]);

  const total = countSnapshot.data().count;

  const items = snapshot.docs.map((doc) => ({
    id: doc.id,
    ...doc.data(),
    createdAt: serializeTimestamp(doc.data().createdAt),
    updatedAt: serializeTimestamp(doc.data().updatedAt),
    resolvedAt: serializeTimestamp(doc.data().resolvedAt),
  }));

  return { items, total, page, limit: pageSize };
}

/*
 * ============================================================
 * GET ALL REPORTS (ADMIN) — SERVER-SIDE FILTERED
 * ============================================================
 */

export async function listReports({
  page = 1,
  limit: pageSize = 50,
  status = null,
  targetType = null,
  search = null,
  startDate = null,
  endDate = null,
} = {}) {
  const offset = (page - 1) * pageSize;
  const isSearchActive = !!(search && typeof search === "string" && search.trim());

  let query = db.collection("reports");
  let countQuery = db.collection("reports");

  if (status && REPORT_STATUSES.includes(status)) {
    query = query.where("status", "==", status);
    countQuery = countQuery.where("status", "==", status);
  }

  if (targetType && ["user", "product", "store", "message"].includes(targetType)) {
    query = query.where("targetType", "==", targetType);
    countQuery = countQuery.where("targetType", "==", targetType);
  }

  if (startDate) {
    const start = new Date(startDate);
    if (!Number.isNaN(start.getTime())) {
      query = query.where("createdAt", ">=", start);
      countQuery = countQuery.where("createdAt", ">=", start);
    }
  }

  if (endDate) {
    const end = new Date(endDate);
    if (!Number.isNaN(end.getTime())) {
      query = query.where("createdAt", "<=", end);
      countQuery = countQuery.where("createdAt", "<=", end);
    }
  }

  // When search is active, fetch extra documents so that after client-side
  // filtering the page is still reasonably full.  The total remains the
  // Firestore-only count (approximate while search is active).
  const fetchSize = isSearchActive ? pageSize * 3 : pageSize;

  const [snapshot, countSnapshot] = await Promise.all([
    query.orderBy("createdAt", "desc").offset(offset).limit(fetchSize).get(),
    countQuery.count().get(),
  ]);

  let items = snapshot.docs.map((doc) => ({
    id: doc.id,
    ...doc.data(),
    createdAt: serializeTimestamp(doc.data().createdAt),
    updatedAt: serializeTimestamp(doc.data().updatedAt),
    resolvedAt: serializeTimestamp(doc.data().resolvedAt),
  }));

  if (isSearchActive) {
    const keyword = search.trim().toLowerCase();
    items = items.filter((item) => {
      const reason = (item.reason || "").toLowerCase();
      const description = (item.description || "").toLowerCase();
      const reporterName = (item.reporterName || "").toLowerCase();
      const reporterUsername = (item.reporterUsername || "").toLowerCase();
      const reportedUserName = (item.reportedUserName || "").toLowerCase();
      const targetTitle = (item.targetTitle || "").toLowerCase();

      return (
        reason.includes(keyword)
        || description.includes(keyword)
        || reporterName.includes(keyword)
        || reporterUsername.includes(keyword)
        || reportedUserName.includes(keyword)
        || targetTitle.includes(keyword)
      );
    }).slice(0, pageSize);
  }

  const total = countSnapshot.data().count;

  return {
    items,
    total,
    page,
    limit: pageSize,
    isSearchActive,
  };
}

/*
 * ============================================================
 * GET REPORT BY ID (ADMIN) — WITH TARGET ENRICHMENT
 * ============================================================
 */

export async function getReportById(reportId) {
  if (!reportId) {
    throw createError("Report ID is required.", 400);
  }

  const reportSnapshot = await db.collection("reports").doc(reportId).get();

  if (!reportSnapshot.exists) {
    throw createError("Report not found.", 404);
  }

  const reportData = reportSnapshot.data();
  const report = {
    id: reportSnapshot.id,
    ...reportData,
    createdAt: serializeTimestamp(reportData.createdAt),
    updatedAt: serializeTimestamp(reportData.updatedAt),
    resolvedAt: serializeTimestamp(reportData.resolvedAt),
  };

  let reportedUser = null;
  let targetProduct = null;

  const enrichmentTasks = [];

  if (reportData.reportedUserId) {
    enrichmentTasks.push(
      db.collection("users").doc(reportData.reportedUserId).get()
        .then((snap) => {
          if (snap.exists) {
            const d = snap.data();
            reportedUser = {
              uid: snap.id,
              fullname: d.fullname || null,
              username: d.username || null,
              role: d.role || null,
              status: d.status || "active",
              verificationStatus: d.verificationStatus || null,
              verified: d.verified || false,
            };
          }
        })
        .catch(() => {}),
    );
  }

  if (reportData.targetType === "product" && reportData.targetId) {
    enrichmentTasks.push(
      db.collection("products").doc(reportData.targetId).get()
        .then((snap) => {
          if (snap.exists) {
            const d = snap.data();
            targetProduct = {
              id: snap.id,
              title: d.title || null,
              category: d.category || null,
              available: d.available !== false,
              sellingMode: d.sellingMode || null,
              farmerId: d.farmerId || null,
              preOrderLimit: d.preOrderLimit || null,
              reservedQuantity: d.reservedQuantity || 0,
              expectedAvailability: d.expectedAvailability || null,
            };
          }
        })
        .catch(() => {}),
    );
  }

  if (enrichmentTasks.length > 0) {
    await Promise.all(enrichmentTasks);
  }

  return { ...report, reportedUser, targetProduct };
}
