import fastifySwagger from '@fastify/swagger';
import fastifySwaggerUi from '@fastify/swagger-ui';
import { sql } from 'drizzle-orm';
import Fastify, { type FastifyServerOptions } from 'fastify';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import type { Db } from './db/client';
import { registerErrorHandling } from './http/errors';
import { queueRoutes } from './http/queue-routes';
import { workerRoutes } from './http/worker-routes';
import { createQueueService, type QueueService } from './queue/queue-service';
import { startReaper } from './queue/reaper';

export interface AppDependencies {
  db: Db;
  reaperIntervalMs?: number;
}

export async function buildApp(dependencies: AppDependencies, options: FastifyServerOptions = {}) {
  const app = Fastify(options).withTypeProvider<ZodTypeProvider>();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  registerErrorHandling(app);
  await app.register(fastifySwagger, {
    openapi: {
      openapi: '3.1.0',
      info: { title: 'Task Queue API', version: '1.0.0' },
      tags: [
        { name: 'producer', description: 'Enqueue, inspect, and requeue from the DLQ. Used by producers and the UI.' },
        { name: 'worker', description: 'Claim and settle leases. Requires the x-worker-id header.' },
      ],
    },
    transform: jsonSchemaTransform,
  });
  await app.register(fastifySwaggerUi, { routePrefix: '/docs' });

  const queue = createQueueService(dependencies.db);
  app.decorate('queue', queue);

  app.get('/healthz', { schema: { hide: true } }, async () => {
    await dependencies.db.execute(sql`select 1`);
    return { ok: true };
  });

  await app.register(queueRoutes);
  await app.register(workerRoutes);

  if (dependencies.reaperIntervalMs !== undefined) {
    app.addHook('onClose', startReaper(queue, dependencies.reaperIntervalMs, app.log));
  }
  return app;
}

export type App = Awaited<ReturnType<typeof buildApp>>;

declare module 'fastify' {
  interface FastifyInstance {
    queue: QueueService;
  }
}
