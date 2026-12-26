/** Ошибка, которую можно показать кассиру. Остальные ошибки наружу уходят как 500 без подробностей */
export class ApiError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.field = extra.field;
    this.details = extra.details;
  }
}

export const invalid = (field, message) => new ApiError(400, 'INVALID', message, { field });
export const notFound = (message) => new ApiError(404, 'NOT_FOUND', message);
