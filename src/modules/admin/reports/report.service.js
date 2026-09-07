import { db } from "../../../config/firebase.js";

const REPORT_STATUSES = ["pending", "reviewing", "resolved", "dismissed"];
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
  } else {
    updateData.resolvedAt = null;
    updateData.resolvedBy = null;
  }

  await reportRef.update(updateData);

  return {
    id: reportId,
    status,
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
    reporterName = "",
    reporterUsername = "",
    reporterEmail = "",
    reporterRole = "",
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

  if (actorUid === reportedUserId) {
    throw createError("You cannot report yourself.", 400);
  }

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

export async function getUserReports(actorUid, { page = 1, limit: pageSize = 20 } = {}) {
  const offset = (page - 1) * pageSize;

  const snapshot = await db
    .collection("reports")
    .where("reporterId", "==", actorUid)
    .orderBy("createdAt", "desc")
    .offset(offset)
    .limit(pageSize)
    .get();

  // Get total count for pagination metadata
  const countSnapshot = await db
    .collection("reports")
    .where("reporterId", "==", actorUid)
    .count()
    .get();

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
 * GET ALL REPORTS (ADMIN)
 * ============================================================
 */

export async function listReports({ page = 1, limit: pageSize = 50 } = {}) {
  const offset = (page - 1) * pageSize;

  const [snapshot, countSnapshot] = await Promise.all([
    db
      .collection("reports")
      .orderBy("createdAt", "desc")
      .offset(offset)
      .limit(pageSize)
      .get(),
    db.collection("reports").count().get(),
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
