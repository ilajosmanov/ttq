import { type DlqQuery, type EnqueueBody, Task as TaskContract, type TaskListQuery } from '@tq/shared/api';
import type { Db } from '../db/client';
import { queueRepository } from '../db/queue-repository';
import type { TaskRow } from '../db/schema';
import type { Lease } from '../db/task-repository';
import { taskRepository } from '../db/task-repository';
import { fail, ok } from './errors';

export type { Lease };
export type QueueService = ReturnType<typeof createQueueService>;

export function createQueueService(db: Db) {
  const whyNotHeld = async (id: string) =>
    (await taskRepository.find(db, id)) === undefined ? fail('not_found') : fail('lease_lost');

  return {
    async enqueue(queue: string, body: EnqueueBody) {
      const policy = await queueRepository.ensure(db, queue);
      const { row, created } = await taskRepository.insert(
        db,
        { queue, type: body.type, payload: body.payload, maxAttempts: policy.maxAttempts, delayMs: body.delay ?? 0 },
        body.dedupeKey === undefined ? undefined : { key: body.dedupeKey, windowMs: policy.dedupeWindowMs },
      );
      return { task: toTask(row), deduplicated: !created };
    },

    async claim(queue: string, workerId: string, max: number) {
      const { leaseMs } = await queueRepository.ensure(db, queue);
      const rows = await taskRepository.claimReady(db, { queue, workerId, max, leaseMs });
      return { tasks: rows.map(toTask), leaseMs };
    },

    async extend(id: string, lease: Lease) {
      const leaseUntil = await taskRepository.extendLease(db, id, lease);
      return leaseUntil === undefined ? whyNotHeld(id) : ok({ leaseUntil: leaseUntil.toISOString() });
    },

    async ack(id: string, lease: Lease, result: unknown) {
      const completed = await taskRepository.complete(db, id, lease, result);
      if (completed !== undefined) return ok(toTask(completed));
      const current = await taskRepository.find(db, id);
      if (current === undefined) return fail('not_found');
      return isRepeatedAck(current, lease) ? ok(toTask(current)) : fail('lease_lost');
    },

    async nack(id: string, lease: Lease, failure: { reason: string; retryable: boolean }) {
      const failed = await taskRepository.fail(db, id, lease, failure);
      return failed === undefined ? whyNotHeld(id) : ok(toTask(failed));
    },

    async release(id: string, lease: Lease, reason: string) {
      const released = await taskRepository.release(db, id, lease, reason);
      return released === undefined ? whyNotHeld(id) : ok(toTask(released));
    },

    async requeue(id: string) {
      const requeued = await taskRepository.requeueDeadLetter(db, id);
      if (requeued !== undefined) return ok(toTask(requeued));
      return (await taskRepository.find(db, id)) === undefined ? fail('not_found') : fail('not_in_dlq');
    },

    async deadLetters(queue: string, page: DlqQuery) {
      if ((await queueRepository.find(db, queue)) === undefined) return fail('not_found');
      return ok(
        toPage(await taskRepository.listDeadLetters(db, queue, page.limit + 1, decodeCursor(page.cursor)), page.limit),
      );
    },

    async tasks(queue: string, query: TaskListQuery) {
      if ((await queueRepository.find(db, queue)) === undefined) return fail('not_found');
      const rows = await taskRepository.list(db, queue, query.status, query.limit + 1, decodeCursor(query.cursor));
      return ok(toPage(rows, query.limit));
    },

    async getTask(id: string) {
      const row = await taskRepository.find(db, id);
      return row === undefined ? undefined : toTask(row);
    },

    async stats(queue?: string) {
      const rows = await queueRepository.stats(db, queue);
      return rows.map(({ name, ...stats }) => ({ name, stats }));
    },

    reapExpiredLeases: () => taskRepository.releaseExpiredLeases(db),
  };
}

function isRepeatedAck(task: TaskRow, lease: Lease) {
  return task.status === 'succeeded' && task.leaseOwner === lease.workerId && task.attempts === lease.attempt;
}

function toPage(rows: (TaskRow & { atMicros: string })[], limit: number) {
  const items = rows.slice(0, limit);
  const last = rows.length > limit ? items.at(-1) : undefined;
  return {
    items: items.map(toTask),
    nextCursor: last === undefined ? null : `${last.atMicros}_${last.id}`,
  };
}

function decodeCursor(cursor: string | undefined) {
  if (cursor === undefined) return undefined;
  const [atMicros = '', id = ''] = cursor.split('_');
  return { atMicros, id };
}

const iso = (date: Date | null) => date?.toISOString() ?? null;

function toTask(row: TaskRow) {
  return TaskContract.parse({
    ...row,
    runAt: row.runAt.toISOString(),
    leaseUntil: iso(row.leaseUntil),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    completedAt: iso(row.completedAt),
    dlqAt: iso(row.dlqAt),
  });
}
