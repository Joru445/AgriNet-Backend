export function sendSuccess(res, { status = 200, data = null, message = null } = {}) {
  const body = { success: true };
  if (message) body.message = message;
  if (data !== null) body.data = data;
  return res.status(status).json(body);
}

export function sendError(res, err) {
  const status = err?.status || err?.statusCode || 500;
  const message = err?.expose ? err.message : "Internal server error";
  return res.status(status).json({ success: false, message });
}

export function sendPaginated(res, { items, total, page, limit, status = 200 }) {
  return res.status(status).json({
    success: true,
    data: items,
    pagination: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    },
  });
}
