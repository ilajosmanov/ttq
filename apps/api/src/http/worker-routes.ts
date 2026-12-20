import {
  AckBody,
  ClaimBody,
  ClaimResponse,
  ExtendBody,
  ExtendResponse,
  NackBody,
  ReleaseBody,
  QueueParams,
  TaskParams,
  TaskResponse,
  WORKER_ID_HEADER,
  WorkerIdHeaders,
} from '@tq/shared/api';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { unwrap, validationError } from './errors';

export const workerRoutes: FastifyPluginAsyncZod = async (app) => {
  const { queue } = app;

  app.post(
    '/queues/:name/claim',
    {
      schema: {
        tags: ['worker'],
        params: QueueParams,
        headers: WorkerIdHeaders,
        body: ClaimBody,
        response: { 200: ClaimResponse },
      },
    },
    async (req) => {
      const workerId = resolveWorkerId(req.headers[WORKER_ID_HEADER], req.body.workerId);
      return queue.claim(req.params.name, workerId, req.body.max);
    },
  );

  app.post(
    '/tasks/:id/ack',
    {
      schema: {
        tags: ['worker'],
        params: TaskParams,
        headers: WorkerIdHeaders,
        body: AckBody,
        response: { 200: TaskResponse },
      },
    },
    async (req) => {
      const lease = { workerId: req.headers[WORKER_ID_HEADER], attempt: req.body.attempt };
      return { task: unwrap(await queue.ack(req.params.id, lease, req.body.result), `Task ${req.params.id}`) };
    },
  );

  app.post(
    '/tasks/:id/nack',
    {
      schema: {
        tags: ['worker'],
        params: TaskParams,
        headers: WorkerIdHeaders,
        body: NackBody,
        response: { 200: TaskResponse },
      },
    },
    async (req) => {
      const lease = { workerId: req.headers[WORKER_ID_HEADER], attempt: req.body.attempt };
      const failure = { reason: req.body.reason, retryable: req.body.retryable };
      return { task: unwrap(await queue.nack(req.params.id, lease, failure), `Task ${req.params.id}`) };
    },
  );

  app.post(
    '/tasks/:id/release',
    {
      schema: {
        tags: ['worker'],
        params: TaskParams,
        headers: WorkerIdHeaders,
        body: ReleaseBody,
        response: { 200: TaskResponse },
      },
    },
    async (req) => {
      const lease = { workerId: req.headers[WORKER_ID_HEADER], attempt: req.body.attempt };
      return { task: unwrap(await queue.release(req.params.id, lease, req.body.reason), `Task ${req.params.id}`) };
    },
  );

  app.post(
    '/tasks/:id/extend',
    {
      schema: {
        tags: ['worker'],
        params: TaskParams,
        headers: WorkerIdHeaders,
        body: ExtendBody,
        response: { 200: ExtendResponse },
      },
    },
    async (req) => {
      const workerId = resolveWorkerId(req.headers[WORKER_ID_HEADER], req.body.workerId);
      return unwrap(
        await queue.extend(req.params.id, { workerId, attempt: req.body.attempt }),
        `Task ${req.params.id}`,
      );
    },
  );
};

function resolveWorkerId(header: string, bodyWorkerId: string | undefined) {
  if (bodyWorkerId !== undefined && bodyWorkerId !== header) {
    throw validationError(`body.workerId must match the ${WORKER_ID_HEADER} header`);
  }
  return header;
}
