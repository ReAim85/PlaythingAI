// Errors that become a JSON response: { success: false, error, code } with the given status (see docs/product/API.md).
// Throw these from routes; anything else becomes a 500 with a generic message (details only in the server log).
export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (message, code = "validation_error", details) => new AppError(400, code, message, details);
export const unauthorized = (message = "Please log in again.") => new AppError(401, "unauthorized", message);
export const forbidden = (message = "You can't do that.", code = "forbidden") => new AppError(403, code, message);
export const notFound = (message = "Not found.") => new AppError(404, "not_found", message);
export const conflict = (message, code = "conflict") => new AppError(409, code, message);
export const paymentRequired = (message = "You have no interview credits left.") =>
  new AppError(402, "no_credits", message);
export const unavailable = (message, code) => new AppError(503, code, message);

// Validates `data` with a zod schema; throws a 400 naming the first problem.
export function validate(schema, data) {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue.path.length ? `${issue.path.join(".")}: ` : "";
    throw badRequest(`${where}${issue.message}`);
  }
  return parsed.data;
}
