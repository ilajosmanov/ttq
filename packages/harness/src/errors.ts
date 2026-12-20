export class RetryableError extends Error {
  override readonly name: string = 'RetryableError';
}

export class PermanentError extends Error {
  override readonly name: string = 'PermanentError';
}

export const isRetryable = (err: unknown) => !(err instanceof PermanentError);

export const errorMessage = (err: unknown) => (err instanceof Error ? `${err.name}: ${err.message}` : String(err));
