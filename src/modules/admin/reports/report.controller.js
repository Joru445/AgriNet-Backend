import { updateReportStatus } from "./report.service.js";

export async function changeReportStatus(req, res, next) {
  try {
    const { reportId } = req.params;
    const { status, adminNotes } = req.body;

    const updatedReport = await updateReportStatus(
      reportId,
      status,
      req.user.uid,
      adminNotes,
    );

    res.status(200).json({
      success: true,
      message: `Report status updated to ${status}.`,
      report: updatedReport,
    });
  } catch (error) {
    next(error);
  }
}