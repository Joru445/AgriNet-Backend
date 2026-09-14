import {
  listAdminTransactions,
  getAdminTransactionById,
  getTransactionSummary,
} from "./transaction.service.js";

export async function listTransactions(req, res, next) {
  try {
    const {
      page,
      limit,
      search,
      status,
      type,
      dateFrom,
      dateTo,
      sortBy,
      sortOrder,
    } = req.query;

    const parsedPage = Math.max(1, Math.floor(Number(page) || 1));
    const parsedLimit = Math.max(1, Math.min(50, Math.floor(Number(limit) || 24)));

    const result = await listAdminTransactions({
      page: parsedPage,
      limit: parsedLimit,
      search: search || "",
      status: status || "",
      type: type || "",
      dateFrom: dateFrom || "",
      dateTo: dateTo || "",
      sortBy: sortBy || "createdAt",
      sortOrder: sortOrder || "desc",
    });

    res.status(200).json({
      success: true,
      data: result.inquiries,
      pagination: {
        total: result.total,
        page: result.page,
        limit: result.limit,
        totalPages: result.totalPages,
        hasMore: result.hasMore,
        isSearchActive: result.isSearchActive || false,
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function getTransaction(req, res, next) {
  try {
    const { id } = req.params;

    const inquiry = await getAdminTransactionById(id);

    res.status(200).json({
      success: true,
      data: inquiry,
    });
  } catch (error) {
    next(error);
  }
}

export async function getSummary(req, res, next) {
  try {
    const summary = await getTransactionSummary();

    res.status(200).json({
      success: true,
      data: summary,
    });
  } catch (error) {
    next(error);
  }
}
