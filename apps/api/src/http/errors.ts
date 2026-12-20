import type { ErrorCode } from '@tq/shared/api';
import type { FastifyInstance } from 'fastify';
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod';
import type { Outcome } from '../queue/errors';

class AppError extends Error {
  override readonly name = 'AppError';

  constructor(
    readonly statusCode: number,
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

const notFound = (what: string) => new AppError(404, 'NOT_FOUND', `${what} not found`);

export function unwrap<T>(outcome: Outcome<T>, what: string) {
  if (outcome.ok) return outcome.value;
  switch (outcome.error) {
    case 'not_found':
      throw notFound(what);
    case 'lease_lost':
      throw new AppError(409, 'LEASE_LOST', `${what} is not leased to this worker and attempt`);
    case 'not_in_dlq':
      throw new AppError(409, 'INVALID_STATE', `${what} is not in the DLQ`);
  }
}

export const orNotFound = <T>(value: T | undefined, what: string) => {
  if (value === undefined) throw notFound(what);
  return value;
};

export const validationError = (message: string) => new AppError(400, 'VALIDATION_ERROR', message);

const errorBody = (code: ErrorCode, message: string, details?: unknown) => ({
  error: details === undefined ? { code, message } : { code, message, details },
});

const clientErrorStatus = (err: unknown) => {
  if (!(err instanceof Error) || !('statusCode' in err) || typeof err.statusCode !== 'number') return undefined;
  return err.statusCode >= 400 && err.statusCode < 500 ? err.statusCode : undefined;
};

export function registerErrorHandling(app: FastifyInstance) {
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) {
      return reply.status(err.statusCode).send(errorBody(err.code, err.message, err.details));
    }
    if (hasZodFastifySchemaValidationErrors(err)) {
      const issues = err.validation.map((v) => ({
        in: err.validationContext,
        path: v.instancePath,
        message: v.message,
      }));
      return reply.status(400).send(errorBody('VALIDATION_ERROR', 'Request validation failed', issues));
    }
    const status = clientErrorStatus(err);
    if (status !== undefined && err instanceof Error) {
      return reply.status(status).send(errorBody('VALIDATION_ERROR', err.message));
    }
    req.log.error({ err }, 'unhandled error');
    return reply.status(500).send(errorBody('INTERNAL', 'Internal server error'));
  });

  app.setNotFoundHandler((req, reply) => {
    void reply.status(404).send(errorBody('NOT_FOUND', `Route ${req.method} ${req.url} not found`));
  });
}
