import { db } from "../../../config/firebase.js";

const REPORT_STATUSES = ["pending", "reviewing", "resolved", "dismissed"];

export async function updateReportStatus(reportId, status, requesterUid, adminNotes = "") {
  if (!reportId) {
    const error = new Error("Report ID is required.");
    error.statusCode = 400;
    error.expose = true;
    throw error;
  }

  if (!REPORT_STATUSES.includes(status)) {
    const error = new Error("Invalid report status.");
    error.statusCode = 400;
    error.expose = true;
    throw error;
  }

  const reportRef = db.collection("reports").doc(reportId);

  const reportSnapshot = await reportRef.get();

  if (!reportSnapshot.exists) {
    const error = new Error("Report not found.");
    error.statusCode = 404;
    error.expose = true;
    throw error;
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