import {
  updateReportStatus,
  createReport,
  getUserReports,
  listReports,
  getReportById,
} from "./report.service.js";

function parsePagination(query) {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));
  return { page, limit };
}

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

export async function createReportController(req, res, next) {
  try {
    const report = await createReport(req.user.uid, req.body);

    res.status(201).json({
      success: true,
      data: report,
    });
  } catch (error) {
    next(error);
  }
}

export async function getUserReportsController(req, res, next) {
  try {
    const { page, limit } = parsePagination(req.query);
    const { status, targetId } = req.query;
    const result = await getUserReports(req.user.uid, {
      page,
      limit,
      status: status || null,
      targetId: targetId || null,
    });

    res.status(200).json({
      success: true,
      data: result.items,
      pagination: {
        total: result.total,
        page: result.page,
        limit: result.limit,
        totalPages: Math.ceil(result.total / result.limit),
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function listReportsController(req, res, next) {
  try {
    const { page, limit } = parsePagination(req.query);
    const { status, targetType, search, startDate, endDate } = req.query;

    const result = await listReports({
      page,
      limit,
      status: status || null,
      targetType: targetType || null,
      search: search || null,
      startDate: startDate || null,
      endDate: endDate || null,
    });

    res.status(200).json({
      success: true,
      data: result.items,
      pagination: {
        total: result.total,
        page: result.page,
        limit: result.limit,
        totalPages: Math.ceil(result.total / result.limit),
        isSearchActive: result.isSearchActive || false,
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function getReportByIdController(req, res, next) {
  try {
    const { reportId } = req.params;
    const report = await getReportById(reportId);

    res.status(200).json({
      success: true,
      data: report,
    });
  } catch (error) {
    next(error);
  }
}
