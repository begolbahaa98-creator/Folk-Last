export type AppErrorCode =
  | 'unauthenticated'
  | 'permission-denied'
  | 'invalid-argument'
  | 'failed-precondition'
  | 'resource-exhausted'
  | 'not-found'
  | 'aborted'
  | 'unavailable';

export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(code: AppErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.details = details;
    this.status = mapErrorCodeToHttpStatus(code);
  }
}

export function mapErrorCodeToHttpStatus(code: AppErrorCode): number {
  switch (code) {
    case 'unauthenticated':
      return 401;
    case 'permission-denied':
      return 403;
    case 'invalid-argument':
      return 400;
    case 'failed-precondition':
      return 412;
    case 'resource-exhausted':
      return 429;
    case 'not-found':
      return 404;
    case 'aborted':
      return 409;
    case 'unavailable':
      return 503;
  }
}
