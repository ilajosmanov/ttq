import { setTimeout as sleep } from 'node:timers/promises';
import { PermanentError, RetryableError } from '@tq/harness/errors';
import { createWorker, type Handler, type Worker } from '@tq/harness/worker';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test';
import { createQueue, type QueuePolicy } from './fixtures/queue-policy';
import { jsTask } from './fixtures/tasks';
import { startTestServer, type TestServer } from './fixtures/test-server';
import { silentLogger } from './fixtures/workers';

const POLL = { timeout: 5_000, interval: 25 };

describe('worker harness', () => {
  let server: TestServer;
  let running: Worker[] = [];
  beforeAll(async () => {
    server = await startTestServer({ reaperIntervalMs: 50 });
  });
  afterEach(async () => {
    await Promise.all(running.map(async (w) => w.stop()));
    running = [];
  });
  afterAll(async () => server.close());

  const runWorker = async (
    handler: Handler<'js'>,
    policy: QueuePolicy = {},
    shutdownGraceMs = 1_000,
    fetchImpl?: typeof fetch,
  ) => {
    const queue = await createQueue(server.dbh, policy);
    const worker = createWorker({
      baseUrl: server.baseUrl,
      queue,
      workerId: 'harness-worker',
      logger: silentLogger,
      concurrency: 1,
      pollIntervalMs: 20,
      shutdownGraceMs,
      ...(fetchImpl && { fetch: fetchImpl }),
    }).register('js', handler);
    running.push(worker);
    void worker.start();
    const { task } = await server.producer.enqueue(queue, jsTask());
    const settled = async (status: string) =>
      vi.waitFor(async () => {
        const current = (await server.producer.getTask(task.id)).task;
        expect(current.status).toBe(status);
        return current;
      }, POLL);
    return { queue, worker, task, settled };
  };

  const untilAborted = async (signal: AbortSignal) =>
    new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));

  it('retries an ack that hits a network error and then a 503, so the result is not lost', async () => {
    let ackCalls = 0;
    const flaky: typeof fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.endsWith('/ack')) {
        ackCalls++;
        if (ackCalls === 1) throw new TypeError('fetch failed');
        if (ackCalls === 2) return new Response('{}', { status: 503 });
      }
      return fetch(input, init);
    };
    const { settled } = await runWorker(async () => 'kept', {}, 1_000, flaky);
    expect(await settled('succeeded')).toMatchObject({ attempts: 1, result: 'kept' });
    expect(ackCalls).toBe(3);
  });

  it('nacks a RetryableError, and the next attempt succeeds', async () => {
    const { settled } = await runWorker(async (task) => {
      if (task.attempts === 1) throw new RetryableError('flaky dependency');
      return 'second time lucky';
    });
    expect(await settled('succeeded')).toMatchObject({
      attempts: 2,
      result: 'second time lucky',
      lastError: 'RetryableError: flaky dependency',
    });
  });

  it('treats an unclassified error as retryable until max attempts, then the task is in the DLQ', async () => {
    const { settled } = await runWorker(
      async () => {
        throw new Error('boom');
      },
      { maxAttempts: 3 },
    );
    expect(await settled('dlq')).toMatchObject({ attempts: 3, lastError: 'Error: boom' });
  });

  it('dead-letters a PermanentError on the first attempt', async () => {
    const { settled } = await runWorker(
      async () => {
        throw new PermanentError('SyntaxError: Unexpected token');
      },
      { maxAttempts: 5 },
    );
    expect(await settled('dlq')).toMatchObject({
      attempts: 1,
      lastError: 'PermanentError: SyntaxError: Unexpected token',
    });
  });

  it('keeps a task that outlives its lease alive with heartbeats', async () => {
    const { settled } = await runWorker(
      async () => {
        await sleep(1_000);
        return 'slow but fine';
      },
      { leaseMs: 300 },
    );
    expect(await settled('succeeded')).toMatchObject({ attempts: 1, result: 'slow but fine' });
  });

  it('aborts the handler when its lease is lost, and does not report the stale outcome', async () => {
    const reasons: unknown[] = [];
    const { task } = await runWorker(
      async (_task, ctx) => {
        await untilAborted(ctx.signal).catch((reason: unknown) => reasons.push(reason));
        return 'stale result';
      },
      { leaseMs: 600 },
    );
    await vi.waitFor(async () => expect((await server.producer.getTask(task.id)).task.status).toBe('in_flight'), POLL);
    await server.dbh.pool.query(`UPDATE tasks SET lease_until = now() - interval '1 second' WHERE id = $1`, [task.id]);

    await vi.waitFor(() => expect(reasons).not.toHaveLength(0), POLL);
    expect(reasons[0]).toBe('lease lost');
    const current = (await server.producer.getTask(task.id)).task;
    expect(current.result).toBeNull();
    expect(current.lastError).toBe('lease expired (held by harness-worker)');
  });

  it('on stop, hands a task that outlives the grace period back at once, without spending an attempt', async () => {
    const { worker, settled } = await runWorker(
      async (_task, ctx) => untilAborted(ctx.signal),
      { maxAttempts: 1, backoffBaseMs: 60_000 },
      100,
    );
    await settled('in_flight');
    await worker.stop();
    const released = await settled('ready');
    expect(released).toMatchObject({ attempts: 1, maxAttempts: 2, lastError: 'worker shutting down' });
    expect(Date.parse(released.runAt)).toBeLessThanOrEqual(Date.now());
  });

  it('on stop, gives up on a handler that ignores the abort and leaves its task to the lease', async () => {
    let finish: (value: string) => void = () => undefined;
    const late = new Promise<string>((resolve) => {
      finish = resolve;
    });
    const { worker, settled } = await runWorker(async () => late, { leaseMs: 300 }, 100);
    await settled('in_flight');
    await worker.stop();
    expect(await settled('ready')).toMatchObject({ lastError: 'lease expired (held by harness-worker)' });
    finish('too late');
  });

  it('claims again as soon as a slot frees up, and stops at once, instead of sitting out the poll interval', async () => {
    const queue = await createQueue(server.dbh);
    const tasks = await Promise.all([1, 2].map(async () => (await server.producer.enqueue(queue, jsTask())).task));
    const worker = createWorker({
      baseUrl: server.baseUrl,
      queue,
      workerId: 'busy-worker',
      logger: silentLogger,
      concurrency: 1,
      pollIntervalMs: 60_000,
    }).register('js', async () => 'done');
    void worker.start();
    await vi.waitFor(async () => {
      for (const task of tasks) expect((await server.producer.getTask(task.id)).task.status).toBe('succeeded');
    }, POLL);
    const stopping = performance.now();
    await worker.stop();
    expect(performance.now() - stopping).toBeLessThan(1_000);
  });

  it('dead-letters a task whose type has no registered handler', async () => {
    const queue = await createQueue(server.dbh);
    const worker = createWorker({
      baseUrl: server.baseUrl,
      queue,
      workerId: 'js-only',
      logger: silentLogger,
      pollIntervalMs: 20,
    }).register('js', async () => 'unused');
    running.push(worker);
    void worker.start();
    const { task } = await server.producer.enqueue(queue, {
      type: 'http',
      payload: { method: 'GET', url: 'http://127.0.0.1:1/' },
    });
    const dead = await vi.waitFor(async () => {
      const current = (await server.producer.getTask(task.id)).task;
      expect(current.status).toBe('dlq');
      return current;
    }, POLL);
    expect(dead.lastError).toBe('PermanentError: No handler registered for task type "http"');
  });
});
