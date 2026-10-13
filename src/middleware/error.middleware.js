// eslint-disable-next-line no-unused-vars -- Express requires a 4-arity signature to recognize error middleware
export function errorHandler(err, req, res, next) {
  console.error(JSON.stringify({
    event: "request_error", requestId: req.requestId,
    code: err.statusCode || err.status || 500,
    error: err.message,
  }));

  const statusCode = err.statusCode || err.status || 500;
  const message = err.expose ? err.message : "Internal server error";

  res.status(statusCode).json({
    success: false,
    message,
    requestId: req.requestId,
  });
}