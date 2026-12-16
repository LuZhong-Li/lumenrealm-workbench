export type ProviderErrorCode =
  | 'INVALID_REQUEST'
  | 'UNSUPPORTED'
  | 'AUTH'
  | 'RATE_LIMIT'
  | 'QUOTA'
  | 'CONTENT_POLICY'
  | 'TIMEOUT'
  | 'CANCELLED'
  | 'UPSTREAM'
  | 'BAD_RESPONSE';

export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  readonly retryable: boolean;
  readonly httpStatus?: number;
  readonly providerCode?: string;
  readonly details?: unknown;

  constructor(
    code: ProviderErrorCode,
    message: string,
    opts: { retryable?: boolean; httpStatus?: number; providerCode?: string; details?: unknown; cause?: unknown } = {},
  ) {
    super(message, opts.cause !== undefined ? { cause: opts.cause } : undefined);
    this.name = 'ProviderError';
    this.code = code;
    this.retryable = opts.retryable ?? (code === 'RATE_LIMIT' || code === 'TIMEOUT' || code === 'UPSTREAM');
    this.httpStatus = opts.httpStatus;
    this.providerCode = opts.providerCode;
    this.details = opts.details;
  }
}

export function isProviderError(err: unknown): err is ProviderError {
  return err instanceof ProviderError;
}

export function errorLooksRetryable(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}
