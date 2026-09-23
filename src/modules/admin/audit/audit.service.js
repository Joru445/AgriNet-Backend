import { db } from "../../../config/firebase.js";

const COLLECTION = "admin-audit-logs";

const VALID_AUDIT_ACTIONS = [
  "user_suspended",
  "user_suspension_lifted",
  "farmer_verification_approved",
  "farmer_verification_rejected",
  "product_disabled",
  "product_re_enabled",
  "report_under_review",
  "report_resolved",
  "report_dismissed",
  "group_created",
  "group_updated",
  "group_deleted",
  "group_application_submitted",
  "group_application_approved",
  "group_application_rejected",
  "group_member_removed",
  "group_manager_assigned",
  "group_manager_permissions_updated",
  "group_manager_removed",
];

function serializeTimestamp(ts) {
  return ts?.toDate?.() ?? ts ?? null;
}

/*
 * ============================================================
 * CREATE AUDIT LOG (fire-and-forget)
 * ============================================================
 *
 * Appends a record to the admin-audit-logs collection.
 * Failures are caught and logged server-side without throwing,
 * so the primary business action is never corrupted.
 */

export async function createAuditLog({ adminId, action, targetType, targetId, metadata = {} }) {
  if (!adminId || !action || !targetType || !targetId) {
    console.error("[AuditLog] Missing required fields:", { adminId, action, targetType, targetId });
    return;
  }

  try {
    await db.collection(COLLECTION).add({
      adminId,
      action,
      targetType,
      targetId,
      metadata,
      timestamp: new Date(),
    });
  } catch (err) {
    console.error("[AuditLog] Failed to write audit log:", err.message);
  }
}

/*
 * ============================================================
 * LIST AUDIT LOGS (ADMIN) — SERVER-SIDE FILTERED
 * ============================================================
 */

export async function listAuditLogs({
  page = 1,
  limit: pageSize = 20,
  action = null,
  targetType = null,
  adminId = null,
  startDate = null,
  endDate = null,
} = {}) {
  const offset = (page - 1) * pageSize;

  let query = db.collection(COLLECTION);
  let countQuery = db.collection(COLLECTION);

  if (action && VALID_AUDIT_ACTIONS.includes(action)) {
    query = query.where("action", "==", action);
    countQuery = countQuery.where("action", "==", action);
  }

  if (targetType && ["user", "product", "report", "farmer", "group"].includes(targetType)) {
    query = query.where("targetType", "==", targetType);
    countQuery = countQuery.where("targetType", "==", targetType);
  }

  if (adminId) {
    query = query.where("adminId", "==", adminId);
    countQuery = countQuery.where("adminId", "==", adminId);
  }

  if (startDate) {
    const start = new Date(startDate);
    if (!Number.isNaN(start.getTime())) {
      query = query.where("timestamp", ">=", start);
      countQuery = countQuery.where("timestamp", ">=", start);
    }
  }

  if (endDate) {
    const end = new Date(endDate);
    if (!Number.isNaN(end.getTime())) {
      query = query.where("timestamp", "<=", end);
      countQuery = countQuery.where("timestamp", "<=", end);
    }
  }

  const [snapshot, countSnapshot] = await Promise.all([
    query.orderBy("timestamp", "desc").offset(offset).limit(pageSize).get(),
    countQuery.count().get(),
  ]);

  const items = snapshot.docs.map((doc) => ({
    id: doc.id,
    ...doc.data(),
    timestamp: serializeTimestamp(doc.data().timestamp),
  }));

  const total = countSnapshot.data().count;

  return { items, total, page, limit: pageSize };
}
