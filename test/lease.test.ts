import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vite-plus/test';
import { createQueue } from './fixtures/queue-policy';
import { jsTask } from './fixtures/tasks';
import { startTestServer, type TestServer } from './fixtures/test-server';

const POLL = { timeout: 5_000, interval: 25 };

describe('leases', () => {
  let server: TestServer;
  beforeAll(async () => {
    server = await startTestServer({ reaperIntervalMs: 50 });
  });
  afterAll(async () => server.close());

  const claimOne = async (queue: string, workerId: string) => {
    const { tasks } = await server.worker(workerId).claim(queue, 1);
    const [task] = tasks;
    if (task === undefined) throw new Error(`${workerId} claimed nothing from ${queue}`);
    return task;
  };

  it('leases a claimed task to its worker for the queue lease length', async () => {
    const queue = await createQueue(server.dbh, { leaseMs: 10_000 });
    await server.producer.enqueue(queue, jsTask());
    const { tasks, leaseMs } = await server.worker('w1').claim(queue, 5);
    expect(leaseMs).toBe(10_000);
    expect(tasks).toHaveLength(1);
    const [task] = tasks;
    expect(task).toMatchObject({ status: 'in_flight', attempts: 1, leaseOwner: 'w1' });
    const leaseLeft = Date.parse(task?.leaseUntil ?? '') - Date.parse(task?.updatedAt ?? '');
    expect(leaseLeft).toBe(10_000);
  });

  it('stores the ack result, and a repeated ack of the same lease returns it again', async () => {
    const queue = await createQueue(server.dbh);
    await server.producer.enqueue(queue, jsTask());
    const task = await claimOne(queue, 'w1');
    const acked = await server.worker('w1').ack(task.id, { attempt: 1, result: { answer: 42 } });
    expect(acked.task).toMatchObject({ status: 'succeeded', result: { answer: 42 } });
    const replayed = await server.worker('w1').ack(task.id, { attempt: 1, result: { answer: 42 } });
    expect(replayed.task.completedAt).toBe(acked.task.completedAt);
    expect((await server.producer.getTask(task.id)).task.result).toEqual({ answer: 42 });
  });

  it('rejects ack, nack, release and extend from another worker or another attempt', async () => {
    const queue = await createQueue(server.dbh);
    await server.producer.enqueue(queue, jsTask());
    const task = await claimOne(queue, 'w1');
    const leaseLost = { status: 409, code: 'LEASE_LOST' };
    await expect(server.worker('w2').ack(task.id, { attempt: 1 })).rejects.toMatchObject(leaseLost);
    await expect(server.worker('w1').ack(task.id, { attempt: 2 })).rejects.toMatchObject(leaseLost);
    await expect(server.worker('w2').nack(task.id, { attempt: 1, reason: 'x' })).rejects.toMatchObject(leaseLost);
    await expect(server.worker('w2').release(task.id, { attempt: 1, reason: 'x' })).rejects.toMatchObject(leaseLost);
    await expect(server.worker('w2').extend(task.id, 1)).rejects.toMatchObject(leaseLost);
    expect((await server.producer.getTask(task.id)).task.status).toBe('in_flight');
  });

  it('answers 404 when the task does not exist', async () => {
    await expect(server.worker('w1').ack(randomUUID(), { attempt: 1 })).rejects.toMatchObject({ status: 404 });
  });

  it('returns an expired lease to ready automatically and fences off the old holder', async () => {
    const queue = await createQueue(server.dbh, { leaseMs: 100 });
    await server.producer.enqueue(queue, jsTask());
    const lost = await claimOne(queue, 'w1');

    const reaped = await vi.waitFor(async () => {
      const current = await server.producer.getTask(lost.id);
      expect(current.task.status).toBe('ready');
      return current;
    }, POLL);
    expect(reaped.task).toMatchObject({ attempts: 1, leaseUntil: null, lastError: 'lease expired (held by w1)' });

    const retaken = await claimOne(queue, 'w2');
    expect(retaken).toMatchObject({ id: lost.id, attempts: 2, leaseOwner: 'w2' });
    await expect(server.worker('w1').ack(lost.id, { attempt: 1 })).rejects.toMatchObject({ code: 'LEASE_LOST' });
    expect((await server.worker('w2').ack(lost.id, { attempt: 2 })).task.status).toBe('succeeded');
  });

  it('moves an expired lease to the DLQ when it was the last attempt', async () => {
    const queue = await createQueue(server.dbh, { leaseMs: 100, maxAttempts: 1 });
    await server.producer.enqueue(queue, jsTask());
    const lost = await claimOne(queue, 'w1');
    const { task } = await vi.waitFor(async () => {
      const current = await server.producer.getTask(lost.id);
      expect(current.task.status).not.toBe('in_flight');
      return current;
    }, POLL);
    expect(task).toMatchObject({ status: 'dlq', attempts: 1, lastError: 'lease expired (held by w1)' });
  });
});
