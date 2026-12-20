import { randomUUID } from 'node:crypto';
import { and, type Column, eq, getColumns, inArray, lt, lte, sql, type SQL } from 'drizzle-orm';
import type { Db } from './client';
import { clock } from './clock';
import { dedupeKeys, queues, tasks, type TaskRow } from './schema';

export interface Lease {
  workerId: string;
  attempt: number;
}

export interface NewTask {
  queue: string;
  type: string;
  payload: unknown;
  maxAttempts: number;
  delayMs: number;
}

export interface DedupeKey {
  key: string;
  windowMs: number;
}

export interface PagePosition {
  atMicros: string;
  id: string;
}

const heldBy = (id: string, lease: Lease) =>
  and(
    eq(tasks.id, id),
    eq(tasks.status, 'in_flight'),
    eq(tasks.leaseOwner, lease.workerId),
    eq(tasks.attempts, lease.attempt),
  );

const withPolicy = eq(queues.name, tasks.queue);

function failureTransition(retryable: boolean, lastError: SQL | string) {
  const settled = { leaseUntil: null, lastError, updatedAt: clock.now };
  if (!retryable) return { ...settled, status: 'dlq' as const, dlqAt: clock.now };
  const retry = lt(tasks.attempts, tasks.maxAttempts);
  const backoffMs = sql`random() * least(${queues.backoffMaxMs}, ${queues.backoffBaseMs} * power(2, ${tasks.attempts} - 1))`;
  return {
    ...settled,
    status: sql`CASE WHEN ${retry} THEN 'ready' ELSE 'dlq' END::task_status`,
    runAt: sql`CASE WHEN ${retry} THEN ${clock.plusMs(backoffMs)} ELSE ${tasks.runAt} END`,
    dlqAt: sql`CASE WHEN ${retry} THEN NULL ELSE ${clock.now} END`,
  };
}

const micros = (column: Column) => sql<string>`(extract(epoch FROM ${column}) * 1000000)::bigint::text`;

const olderThan = (column: Column, id: Column, after: PagePosition) =>
  sql`(${column}, ${id}) < (timestamptz 'epoch' + ${after.atMicros}::bigint * interval '1 microsecond', ${after.id}::uuid)`;

export const taskRepository = {
  async insert(db: Db, task: NewTask, dedupe?: DedupeKey) {
    return db.transaction(async (tx) => {
      const id = randomUUID();
      if (dedupe !== undefined) {
        const expiresAt = clock.plusMs(dedupe.windowMs);
        const claimed = await tx
          .insert(dedupeKeys)
          .values({ queue: task.queue, key: dedupe.key, taskId: id, expiresAt })
          .onConflictDoUpdate({
            target: [dedupeKeys.queue, dedupeKeys.key],
            set: { taskId: id, expiresAt },
            setWhere: lte(dedupeKeys.expiresAt, clock.now),
          })
          .returning({ taskId: dedupeKeys.taskId });
        if (claimed.length === 0) {
          const holder = await tx.query.dedupeKeys.findFirst({
            where: { queue: task.queue, key: dedupe.key },
            with: { task: true },
          });
          if (holder === undefined) throw new Error(`Dedupe key ${dedupe.key} is held, but its row is gone`);
          return { row: holder.task, created: false };
        }
      }
      const [inserted] = await tx
        .insert(tasks)
        .values({ ...task, id, runAt: clock.plusMs(task.delayMs), dedupeKey: dedupe?.key ?? null })
        .returning();
      if (inserted === undefined) throw new Error('INSERT … RETURNING returned no row');
      return { row: inserted, created: true };
    });
  },

  claimReady(db: Db, claim: { queue: string; workerId: string; max: number; leaseMs: number }) {
    const picked = db.$with('picked').as(
      db
        .select({ id: tasks.id })
        .from(tasks)
        .where(and(eq(tasks.queue, claim.queue), eq(tasks.status, 'ready'), lte(tasks.runAt, clock.now)))
        .orderBy(tasks.runAt, tasks.id)
        .limit(claim.max)
        .for('update', { skipLocked: true }),
    );
    return db
      .with(picked)
      .update(tasks)
      .set({
        status: 'in_flight',
        leaseOwner: claim.workerId,
        attempts: sql`${tasks.attempts} + 1`,
        leaseUntil: clock.plusMs(claim.leaseMs),
        updatedAt: clock.now,
      })
      .where(inArray(tasks.id, db.select({ id: picked.id }).from(picked)))
      .returning();
  },

  async extendLease(db: Db, id: string, lease: Lease) {
    const [row] = await db
      .update(tasks)
      .set({ leaseUntil: clock.plusMs(queues.leaseMs), updatedAt: clock.now })
      .from(queues)
      .where(and(withPolicy, heldBy(id, lease)))
      .returning({ leaseUntil: tasks.leaseUntil });
    return row?.leaseUntil ?? undefined;
  },

  async complete(db: Db, id: string, lease: Lease, result: unknown) {
    const [row] = await db
      .update(tasks)
      .set({
        status: 'succeeded',
        result: result ?? null,
        leaseUntil: null,
        completedAt: clock.now,
        updatedAt: clock.now,
      })
      .where(heldBy(id, lease))
      .returning();
    return row;
  },

  async fail(db: Db, id: string, lease: Lease, failure: { reason: string; retryable: boolean }) {
    const [row] = await db
      .update(tasks)
      .set(failureTransition(failure.retryable, failure.reason))
      .from(queues)
      .where(and(withPolicy, heldBy(id, lease)))
      .returning(getColumns(tasks));
    return row;
  },

  async release(db: Db, id: string, lease: Lease, reason: string) {
    const [row] = await db
      .update(tasks)
      .set({
        status: 'ready',
        runAt: clock.now,
        leaseUntil: null,
        maxAttempts: sql`${tasks.maxAttempts} + 1`,
        lastError: reason,
        updatedAt: clock.now,
      })
      .where(heldBy(id, lease))
      .returning();
    return row;
  },

  releaseExpiredLeases(db: Db) {
    return db
      .update(tasks)
      .set(failureTransition(true, sql`'lease expired (held by ' || ${tasks.leaseOwner} || ')'`))
      .from(queues)
      .where(and(withPolicy, eq(tasks.status, 'in_flight'), lt(tasks.leaseUntil, clock.now)))
      .returning({ id: tasks.id, status: tasks.status });
  },

  async requeueDeadLetter(db: Db, id: string) {
    const [row] = await db
      .update(tasks)
      .set({
        status: 'ready',
        attempts: 0,
        maxAttempts: queues.maxAttempts,
        runAt: clock.now,
        leaseOwner: null,
        dlqAt: null,
        updatedAt: clock.now,
      })
      .from(queues)
      .where(and(withPolicy, eq(tasks.id, id), eq(tasks.status, 'dlq')))
      .returning(getColumns(tasks));
    return row;
  },

  find(db: Db, id: string) {
    return db.query.tasks.findFirst({ where: { id } });
  },

  listDeadLetters(db: Db, queue: string, limit: number, after?: PagePosition) {
    return db.query.tasks.findMany({
      where: {
        queue,
        status: 'dlq',
        ...(after && { RAW: (task) => olderThan(task.dlqAt, task.id, after) }),
      },
      orderBy: { dlqAt: 'desc', id: 'desc' },
      limit,
      extras: { atMicros: (task) => micros(task.dlqAt) },
    });
  },

  list(db: Db, queue: string, status: TaskRow['status'] | undefined, limit: number, after?: PagePosition) {
    return db.query.tasks.findMany({
      where: {
        queue,
        ...(status && { status }),
        ...(after && { RAW: (task) => olderThan(task.createdAt, task.id, after) }),
      },
      orderBy: { createdAt: 'desc', id: 'desc' },
      limit,
      extras: { atMicros: (task) => micros(task.createdAt) },
    });
  },
};
