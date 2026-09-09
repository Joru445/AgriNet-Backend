// eslint-disable-next-line no-unused-vars -- Express requires a 4-arity signature to recognize error middleware
export function errorHandler(err, req, res, next) {
  console.error(err);

  const statusCode = err.statusCode || err.status || 500;
  const message = err.expose ? err.message : "Internal server error";

  res.status(statusCode).json({
    success: false,
    message,
  });
}