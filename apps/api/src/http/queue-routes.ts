import {
  DlqQuery,
  EnqueueBody,
  EnqueueResponse,
  QueueListResponse,
  QueueParams,
  QueueStats,
  TaskParams,
  TaskResponse,
  TaskListQuery,
  TaskPage,
} from '@tq/shared/api';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { orNotFound, unwrap } from './errors';

export const queueRoutes: FastifyPluginAsyncZod = async (app) => {
  const { queue } = app;

  app.get('/queues', { schema: { tags: ['producer'], response: { 200: QueueListResponse } } }, async () => ({
    queues: await queue.stats(),
  }));

  app.post(
    '/queues/:name/tasks',
    {
      schema: {
        tags: ['producer'],
        params: QueueParams,
        body: EnqueueBody,
        response: { 200: EnqueueResponse, 201: EnqueueResponse },
      },
    },
    async (req, reply) => {
      const created = await queue.enqueue(req.params.name, req.body);
      return reply.status(created.deduplicated ? 200 : 201).send(created);
    },
  );

  app.get(
    '/queues/:name/stats',
    { schema: { tags: ['producer'], params: QueueParams, response: { 200: QueueStats } } },
    async (req) => {
      const [found] = await queue.stats(req.params.name);
      return orNotFound(found, `Queue ${req.params.name}`).stats;
    },
  );

  app.get(
    '/queues/:name/dlq',
    { schema: { tags: ['producer'], params: QueueParams, querystring: DlqQuery, response: { 200: TaskPage } } },
    async (req) => unwrap(await queue.deadLetters(req.params.name, req.query), `Queue ${req.params.name}`),
  );

  app.get(
    '/queues/:name/tasks',
    { schema: { tags: ['producer'], params: QueueParams, querystring: TaskListQuery, response: { 200: TaskPage } } },
    async (req) => unwrap(await queue.tasks(req.params.name, req.query), `Queue ${req.params.name}`),
  );

  app.post(
    '/tasks/:id/requeue',
    { schema: { tags: ['producer'], params: TaskParams, response: { 200: TaskResponse } } },
    async (req) => ({
      task: unwrap(await queue.requeue(req.params.id), `Task ${req.params.id}`),
    }),
  );

  app.get(
    '/tasks/:id',
    { schema: { tags: ['producer'], params: TaskParams, response: { 200: TaskResponse } } },
    async (req) => ({
      task: orNotFound(await queue.getTask(req.params.id), `Task ${req.params.id}`),
    }),
  );
};
