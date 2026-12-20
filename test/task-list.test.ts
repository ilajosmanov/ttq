import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { createQueue } from './fixtures/queue-policy';
import { jsTask } from './fixtures/tasks';
import { startTestServer, type TestServer } from './fixtures/test-server';

describe('task history', () => {
  let server: TestServer;
  beforeAll(async () => {
    server = await startTestServer();
  });
  afterAll(async () => server.close());

  const w1 = () => server.worker('w1');
  const enqueue = async (queue: string) => (await server.producer.enqueue(queue, jsTask())).task.id;

  const settleOldestTwo = async (queue: string) => {
    const [first, second] = (await w1().claim(queue, 2)).tasks;
    if (first === undefined || second === undefined) throw new Error('expected two tasks to claim');
    await w1().ack(first.id, { attempt: 1, result: { answer: 42 } });
    await w1().nack(second.id, { attempt: 1, reason: 'SyntaxError', retryable: false });
    return { succeeded: first.id, dead: second.id };
  };

  it('lists every task newest first, whatever its status, with its result', async () => {
    const queue = await createQueue(server.dbh);
    const oldest = await enqueue(queue);
    const middle = await enqueue(queue);
    const newest = await enqueue(queue);
    const { succeeded, dead } = await settleOldestTwo(queue);

    const page = await server.producer.tasks(queue);
    expect(page.items.map((t) => t.id)).toEqual([newest, middle, oldest]);
    expect(Object.fromEntries(page.items.map((t) => [t.id, t.status]))).toEqual({
      [newest]: 'ready',
      [succeeded]: 'succeeded',
      [dead]: 'dlq',
    });
    expect(page.items.find((t) => t.id === succeeded)?.result).toEqual({ answer: 42 });
    expect(page.items.find((t) => t.id === dead)?.lastError).toBe('SyntaxError');
    expect(page.nextCursor).toBeNull();
  });

  it('filters by status', async () => {
    const queue = await createQueue(server.dbh);
    await enqueue(queue);
    await enqueue(queue);
    await enqueue(queue);
    const { succeeded } = await settleOldestTwo(queue);

    const page = await server.producer.tasks(queue, { status: 'succeeded' });
    expect(page.items.map((t) => t.id)).toEqual([succeeded]);
  });

  it('pages without repeats or gaps while listed tasks change state', async () => {
    const queue = await createQueue(server.dbh);
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push(await enqueue(queue));
    const newestFirst = ids.toReversed();

    const page1 = await server.producer.tasks(queue, { limit: 2 });
    expect(page1.items.map((t) => t.id)).toEqual(newestFirst.slice(0, 2));

    await settleOldestTwo(queue);

    const page2 = await server.producer.tasks(queue, { limit: 2, cursor: page1.nextCursor ?? '' });
    const page3 = await server.producer.tasks(queue, { limit: 2, cursor: page2.nextCursor ?? '' });
    expect([...page2.items, ...page3.items].map((t) => t.id)).toEqual(newestFirst.slice(2));
    expect(page3.nextCursor).toBeNull();
  });

  it('answers 404 for a queue that never existed', async () => {
    await expect(server.producer.tasks(`missing-${randomUUID()}`)).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
  });
});
