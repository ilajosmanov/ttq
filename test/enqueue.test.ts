import { setTimeout as sleep } from 'node:timers/promises';
import { EnqueueResponse } from '@tq/shared/api';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { createQueue, uniqueQueue } from './fixtures/queue-policy';
import { jsTask } from './fixtures/tasks';
import { startTestServer, type TestServer } from './fixtures/test-server';

describe('enqueue', () => {
  let server: TestServer;
  beforeAll(async () => {
    server = await startTestServer();
  });
  afterAll(async () => server.close());

  const post = async (queue: string, body: object) =>
    fetch(`${server.baseUrl}/queues/${queue}/tasks`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('creates a ready task with the queue defaults and answers 201', async () => {
    const res = await post(uniqueQueue(), jsTask());
    expect(res.status).toBe(201);
    const body = EnqueueResponse.parse(await res.json());
    expect(body.deduplicated).toBe(false);
    expect(body.task).toMatchObject({ status: 'ready', attempts: 0, maxAttempts: 10, leaseOwner: null, result: null });
  });

  it('holds a delayed task back from claim', async () => {
    const queue = uniqueQueue();
    await server.producer.enqueue(queue, { ...jsTask(), delay: 60_000 });
    expect(await server.producer.stats(queue)).toEqual({ ready: 0, delayed: 1, inFlight: 0, dlq: 0, succeeded: 0 });
    expect((await server.worker('w1').claim(queue, 10)).tasks).toEqual([]);
  });

  it('returns the existing task with 200 for a repeated dedupeKey', async () => {
    const queue = uniqueQueue();
    const first = await post(queue, { ...jsTask(), dedupeKey: 'order-1' });
    const second = await post(queue, { ...jsTask('return 2'), dedupeKey: 'order-1' });
    expect([first.status, second.status]).toEqual([201, 200]);
    const [a, b] = [EnqueueResponse.parse(await first.json()), EnqueueResponse.parse(await second.json())];
    expect(b.deduplicated).toBe(true);
    expect(b.task.id).toBe(a.task.id);
    expect(b.task.payload).toEqual({ code: 'return 1' });
  });

  it('collapses 20 concurrent enqueues with one dedupeKey into one task', async () => {
    const queue = uniqueQueue();
    const results = await Promise.all(
      Array.from({ length: 20 }, async () => server.producer.enqueue(queue, { ...jsTask(), dedupeKey: 'burst' })),
    );
    expect(new Set(results.map((r) => r.task.id)).size).toBe(1);
    expect(results.filter((r) => !r.deduplicated)).toHaveLength(1);
    expect((await server.producer.stats(queue)).ready).toBe(1);
  });

  it('accepts the key again once the dedupe window has passed', async () => {
    const queue = await createQueue(server.dbh, { dedupeWindowMs: 100 });
    const first = await server.producer.enqueue(queue, { ...jsTask(), dedupeKey: 'k' });
    await sleep(150);
    const second = await server.producer.enqueue(queue, { ...jsTask(), dedupeKey: 'k' });
    expect(second.deduplicated).toBe(false);
    expect(second.task.id).not.toBe(first.task.id);
  });

  it('scopes dedupe keys to their queue', async () => {
    const [a, b] = [uniqueQueue(), uniqueQueue()];
    const first = await server.producer.enqueue(a, { ...jsTask(), dedupeKey: 'same' });
    const second = await server.producer.enqueue(b, { ...jsTask(), dedupeKey: 'same' });
    expect(second.deduplicated).toBe(false);
    expect(second.task.id).not.toBe(first.task.id);
  });

  it('answers 404 for the stats of a queue that never existed', async () => {
    await expect(server.producer.stats(uniqueQueue())).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });
});
