import type { EnqueueBody } from '@tq/shared/api';
import type { TaskType } from '@tq/shared/payloads';
import { createWorker, type Handler } from '@tq/harness/worker';
import { httpHandler } from '@tq/worker/handlers/http';
import { jsHandler } from '@tq/worker/handlers/js';
import { createLlmHandler } from '@tq/worker/handlers/llm';
import { createFakeLlmProvider } from '@tq/worker/handlers/llm/fake-provider';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vite-plus/test';
import { startHttpTarget, type HttpTarget } from './fixtures/http-target';
import { createQueue } from './fixtures/queue-policy';
import { jsTask } from './fixtures/tasks';
import { startTestServer, type TestServer } from './fixtures/test-server';
import { overlappingRuns, type Run, silentLogger } from './fixtures/workers';

describe('concurrent claim', () => {
  let server: TestServer;
  let target: HttpTarget;
  beforeAll(async () => {
    server = await startTestServer();
    target = await startHttpTarget({ delayMs: 20 });
  });
  afterAll(async () => {
    await target.close();
    await server.close();
  });

  it('never hands one task to two of 10 workers claiming at the same time', async () => {
    const queue = await createQueue(server.dbh);
    await Promise.all(Array.from({ length: 200 }, async () => server.producer.enqueue(queue, jsTask())));

    const drain = async (workerId: string) => {
      const claimed: string[] = [];
      for (;;) {
        const { tasks } = await server.worker(workerId).claim(queue, 5);
        if (tasks.length === 0) return claimed;
        claimed.push(...tasks.map((t) => t.id));
      }
    };
    const perWorker = await Promise.all(Array.from({ length: 10 }, async (_, i) => drain(`w${i}`)));
    const all = perWorker.flat();

    expect(all).toHaveLength(200);
    expect(new Set(all).size).toBe(200);
    expect(perWorker.filter((ids) => ids.length > 0).length).toBeGreaterThan(1);
  });

  it('runs 50 mixed llm/js/http tasks on 4 workers: each at least once, never by two workers at a time', async () => {
    const queue = await createQueue(server.dbh);
    const mixed: (i: number) => EnqueueBody = (i) => {
      if (i % 3 === 0) return { type: 'llm', payload: { model: 'fake-echo', prompt: `task ${i}` } };
      if (i % 3 === 1) return { type: 'js', payload: { code: 'return args.n * 2', args: { n: i } } };
      return { type: 'http', payload: { method: 'POST', url: `${target.url}/echo`, body: { n: i } } };
    };
    const enqueued = await Promise.all(
      Array.from({ length: 50 }, async (_, i) => server.producer.enqueue(queue, mixed(i)).then((r) => r.task)),
    );

    const runs: Run[] = [];
    const timed: <T extends TaskType>(handler: Handler<T>) => Handler<T> = (handler) => async (task, ctx) => {
      const start = performance.now();
      try {
        return await handler(task, ctx);
      } finally {
        runs.push({ taskId: task.id, workerId: ctx.workerId, start, end: performance.now() });
      }
    };

    const workers = Array.from({ length: 4 }, (_, i) =>
      createWorker({
        baseUrl: server.baseUrl,
        queue,
        workerId: `worker-${i}`,
        logger: silentLogger,
        concurrency: 3,
        pollIntervalMs: 20,
      })
        .register('llm', timed(createLlmHandler(createFakeLlmProvider({ latencyMs: 20 }))))
        .register('js', timed(jsHandler))
        .register('http', timed(httpHandler)),
    );
    const loops = workers.map(async (w) => w.start());

    await vi.waitFor(async () => expect((await server.producer.stats(queue)).succeeded).toBe(50), {
      timeout: 20_000,
      interval: 25,
    });
    await Promise.all(workers.map(async (w) => w.stop()));
    await Promise.all(loops);

    expect(overlappingRuns(runs)).toEqual([]);
    expect(new Set(runs.map((r) => r.taskId))).toEqual(new Set(enqueued.map((t) => t.id)));
    expect(new Set(runs.map((r) => r.workerId)).size).toBeGreaterThan(1);

    const stored = await Promise.all(enqueued.map(async (t) => server.producer.getTask(t.id).then((r) => r.task)));
    expect(stored.every((t) => t.status === 'succeeded' && t.result !== null)).toBe(true);
    const js = stored.find((t) => t.type === 'js');
    expect(js?.result).toBe(2);
    expect(await server.producer.stats(queue)).toMatchObject({ ready: 0, inFlight: 0, dlq: 0, succeeded: 50 });
  });
});
