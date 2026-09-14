import { listAuditLogs } from "./audit.service.js";

function parsePagination(query) {
  const page = Math.max(1, Math.floor(Number(query.page) || 1));
  const limit = Math.max(1, Math.min(100, Math.floor(Number(query.limit) || 20)));
  return { page, limit };
}

export async function listAuditLogsController(req, res, next) {
  try {
    const { page, limit } = parsePagination(req.query);
    const { action, targetType, adminId, startDate, endDate } = req.query;

    const result = await listAuditLogs({
      page,
      limit,
      action: action || null,
      targetType: targetType || null,
      adminId: adminId || null,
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
      },
    });
  } catch (error) {
    next(error);
  }
}
