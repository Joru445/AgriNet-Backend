export function sendSuccess(res, { status = 200, data = null, message = null } = {}) {
  const body = { success: true };
  if (message) body.message = message;
  if (data !== null) body.data = data;
  return res.status(status).json(body);
}

export function sendError(res, { status = 500, message = "Internal server error", errors = null } = {}) {
  const body = { success: false, message };
  if (errors) body.errors = errors;
  return res.status(status).json(body);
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
