export function sendSuccess(res, { status = 200, data = null, message = null } = {}) {
  const body = { success: true };
  if (message) body.message = message;
  if (data !== null) body.data = data;
  return res.status(status).json(body);
}

export function sendError(res, err) {
  const status = err?.status || err?.statusCode || 500;
  const message = err?.expose ? err.message : "Internal server error";
  const body = { success: false, message };
  // Stable, non-sensitive application codes let clients distinguish a revoked
  // device session from an offline or server failure without parsing text.
  if (err?.expose && err?.code) body.code = err.code;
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
