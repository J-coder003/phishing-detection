export interface FieldError {
  field: string;
  message: string;
}

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: FieldError[],
  ) {
    super(message);
  }
}

export const Errors = {
  validation: (details: FieldError[], message = 'Some fields are invalid.') =>
    new AppError(400, 'VALIDATION_ERROR', message, details),
  badRequest: (code: string, message: string, details?: FieldError[]) => new AppError(400, code, message, details),
  unauthenticated: (message = 'Please sign in to continue.') => new AppError(401, 'UNAUTHENTICATED', message),
  tokenExpired: () => new AppError(401, 'TOKEN_EXPIRED', 'Your session has expired. Please refresh.'),
  forbidden: (message = "You don't have permission to do that.") => new AppError(403, 'FORBIDDEN', message),
  suspended: () => new AppError(403, 'ACCOUNT_SUSPENDED', 'This account has been suspended. Contact support.'),
  notFound: (what = 'Resource') => new AppError(404, 'NOT_FOUND', `${what} not found.`),
  conflict: (code: string, message: string) => new AppError(409, code, message),
  unprocessable: (code: string, message: string) => new AppError(422, code, message),
};
