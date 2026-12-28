export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function badRequest(message, details) {
  return new ApiError(400, 'bad_request', message, details);
}

export function unauthorized(message = 'Authentication required') {
  return new ApiError(401, 'unauthorized', message);
}

export function forbidden(message = 'You do not have permission to do this') {
  return new ApiError(403, 'forbidden', message);
}

export function notFound(message = 'Not found') {
  return new ApiError(404, 'not_found', message);
}

export function conflict(message, details) {
  return new ApiError(409, 'conflict', message, details);
}

export function validationError(message, details) {
  return new ApiError(422, 'validation_error', message, details);
}

export function tooMany(message = 'Too many requests. Try again later.') {
  return new ApiError(429, 'rate_limited', message);
}

export function parsePagination(query, { defaultLimit = 24, maxLimit = 100 } = {}) {
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const limit = Math.min(maxLimit, Math.max(1, Number.parseInt(query.limit, 10) || defaultLimit));
  return { page, limit, offset: (page - 1) * limit };
}

export function paged(items, total, page, limit) {
  return { items, total, page, limit, pages: Math.max(1, Math.ceil(total / limit)) };
}
