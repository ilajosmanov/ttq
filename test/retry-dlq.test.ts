import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { createQueue } from './fixtures/queue-policy';
import { jsTask } from './fixtures/tasks';
import { startTestServer, type TestServer } from './fixtures/test-server';

describe('retry, DLQ and requeue', () => {
  let server: TestServer;
  beforeAll(async () => {
    server = await startTestServer();
  });
  afterAll(async () => server.close());

  const w1 = () => server.worker('w1');

  const claimOne = async (queue: string) => {
    const [task] = (await w1().claim(queue, 1)).tasks;
    if (task === undefined) throw new Error(`nothing to claim in ${queue}`);
    return task;
  };

  const deadLetter = async (queue: string, reason: string) => {
    await server.producer.enqueue(queue, jsTask());
    const task = await claimOne(queue);
    return (await w1().nack(task.id, { attempt: task.attempts, reason, retryable: false })).task;
  };

  it('puts a retryable failure back to ready, delayed by at most the first backoff step', async () => {
    const queue = await createQueue(server.dbh, { backoffBaseMs: 1_000, backoffMaxMs: 60_000 });
    await server.producer.enqueue(queue, jsTask());
    const task = await claimOne(queue);
    const { task: failed } = await w1().nack(task.id, { attempt: 1, reason: 'HTTP 503' });
    expect(failed).toMatchObject({ status: 'ready', attempts: 1, lastError: 'HTTP 503', leaseUntil: null });
    const delay = Date.parse(failed.runAt) - Date.parse(failed.updatedAt);
    expect(delay).toBeGreaterThanOrEqual(0);
    expect(delay).toBeLessThanOrEqual(1_000);
  });

  it('requeue resets the attempt count and makes the task claimable again', async () => {
    const queue = await createQueue(server.dbh, { maxAttempts: 2 });
    const dead = await deadLetter(queue, 'boom');
    const { task } = await server.producer.requeue(dead.id);
    expect(task).toMatchObject({ status: 'ready', attempts: 0, dlqAt: null, lastError: 'boom' });
    expect(await claimOne(queue)).toMatchObject({ id: dead.id, attempts: 1 });
  });

  it('refuses to requeue a task that is not in the DLQ', async () => {
    const queue = await createQueue(server.dbh);
    const { task } = await server.producer.enqueue(queue, jsTask());
    await expect(server.producer.requeue(task.id)).rejects.toMatchObject({ status: 409, code: 'INVALID_STATE' });
    await expect(server.producer.requeue(randomUUID())).rejects.toMatchObject({ status: 404 });
  });

  it('pages the DLQ newest first, without repeats, even when a listed task is requeued meanwhile', async () => {
    const queue = await createQueue(server.dbh);
    const dead: string[] = [];
    for (let i = 0; i < 5; i++) dead.push((await deadLetter(queue, `fail ${i}`)).id);
    const newestFirst = dead.toReversed();

    const page1 = await server.producer.dlq(queue, { limit: 2 });
    expect(page1.items.map((t) => t.id)).toEqual(newestFirst.slice(0, 2));
    expect(page1.nextCursor).not.toBeNull();

    await server.producer.requeue(newestFirst[1] ?? '');

    const page2 = await server.producer.dlq(queue, { limit: 2, cursor: page1.nextCursor ?? '' });
    expect(page2.items.map((t) => t.id)).toEqual(newestFirst.slice(2, 4));
    const page3 = await server.producer.dlq(queue, { limit: 2, cursor: page2.nextCursor ?? '' });
    expect(page3.items.map((t) => t.id)).toEqual(newestFirst.slice(4));
    expect(page3.nextCursor).toBeNull();
  });

  it('rejects a malformed DLQ cursor with 400', async () => {
    const queue = await createQueue(server.dbh);
    await expect(server.producer.dlq(queue, { cursor: 'page-2' })).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
    });
  });
});
