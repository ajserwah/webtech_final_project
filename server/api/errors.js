// Every API error is sent as { error: { code, message } } with a matching status.

// Throw one of these from any route: errorHandler below turns it into the JSON
// response. status is the HTTP status, code a short stable name the frontend
// can check (web/js/lib/api.js), message plain words a player can read.
class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

// Last stop for /api requests that matched no route.
function notFound(req, res, next) {
  next(new ApiError(404, "notFound", "There is no API route for " + req.method + " " + req.originalUrl + "."));
}

// Known errors become ApiErrors; anything else returns null and becomes a 500.
function toApiError(err) {
  if (err instanceof ApiError) return err;
  // Thrown by express.json() when the body is not valid JSON.
  if (err.type === "entity.parse.failed") {
    return new ApiError(400, "badJson", "The request body is not valid JSON.");
  }
  // Body over express.json()'s size limit.
  if (err.type === "entity.too.large") {
    return new ApiError(413, "tooLarge", "The request body is too large.");
  }
  return null;
}

// Express error handler (needs all 4 arguments). Never sends stack traces to the client.
function errorHandler(err, req, res, next) {
  let apiError = toApiError(err);
  if (!apiError) {
    console.error(err);
    apiError = new ApiError(500, "server", "Something went wrong. Try again.");
  }
  res.status(apiError.status).json({
    error: { code: apiError.code, message: apiError.message },
  });
}

module.exports = { ApiError, notFound, errorHandler };
