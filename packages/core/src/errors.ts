export class AppError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: string, status: number, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

export function invalidParams(message: string, details?: unknown): AppError {
  return new AppError('invalid_params', 400, message, details);
}

export function notFound(message = 'Resource not found'): AppError {
  return new AppError('not_found', 404, message);
}

export function forbidden(message = 'Forbidden'): AppError {
  return new AppError('forbidden', 403, message);
}
