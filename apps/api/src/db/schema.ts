import { eq, gt, gte, sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  primaryKey,
  snakeCase,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

const tstz = () => timestamp({ withTimezone: true, mode: 'date' });

export const taskStatus = pgEnum('task_status', ['ready', 'in_flight', 'succeeded', 'dlq']);

export const queues = snakeCase.table(
  'queues',
  {
    name: text().primaryKey(),
    maxAttempts: integer().notNull().default(10),
    backoffBaseMs: integer().notNull().default(1_000),
    backoffMaxMs: integer().notNull().default(300_000),
    leaseMs: integer().notNull().default(30_000),
    dedupeWindowMs: integer().notNull().default(3_600_000),
    createdAt: tstz().notNull().defaultNow(),
  },
  (t) => [
    check('queues_max_attempts_positive', gte(t.maxAttempts, 1)),
    check('queues_backoff_base_non_negative', gte(t.backoffBaseMs, 0)),
    check('queues_backoff_max_at_least_base', gte(t.backoffMaxMs, t.backoffBaseMs)),
    check('queues_lease_positive', gt(t.leaseMs, 0)),
  ],
);

export const tasks = snakeCase.table(
  'tasks',
  {
    id: uuid().primaryKey().defaultRandom(),
    queue: text()
      .notNull()
      .references(() => queues.name),
    type: text().notNull(),
    payload: jsonb().notNull(),
    status: taskStatus().notNull().default('ready'),
    attempts: integer().notNull().default(0),
    maxAttempts: integer().notNull(),
    runAt: tstz().notNull().defaultNow(),
    leaseOwner: text(),
    leaseUntil: tstz(),
    result: jsonb(),
    lastError: text(),
    dedupeKey: text(),
    createdAt: tstz().notNull().defaultNow(),
    updatedAt: tstz().notNull().defaultNow(),
    completedAt: tstz(),
    dlqAt: tstz(),
  },
  (t) => [
    index('tasks_claim_idx').on(t.queue, t.runAt, t.id).where(eq(t.status, 'ready')),
    index('tasks_lease_expiry_idx').on(t.leaseUntil).where(eq(t.status, 'in_flight')),
    index('tasks_dlq_idx').on(t.queue, t.dlqAt.desc(), t.id.desc()).where(eq(t.status, 'dlq')),
    index('tasks_queue_status_idx').on(t.queue, t.status),
    index('tasks_recent_idx').on(t.queue, t.createdAt.desc(), t.id.desc()),
    check(
      'tasks_lease_consistent',
      sql`(${t.status} = 'in_flight') = (${t.leaseUntil} IS NOT NULL) AND (${t.status} <> 'in_flight' OR ${t.leaseOwner} IS NOT NULL)`,
    ),
    check('tasks_attempts_non_negative', gte(t.attempts, 0)),
  ],
);

export const dedupeKeys = snakeCase.table(
  'dedupe_keys',
  {
    queue: text()
      .notNull()
      .references(() => queues.name),
    key: text().notNull(),
    taskId: uuid().notNull(),
    expiresAt: tstz().notNull(),
  },
  (t) => [primaryKey({ columns: [t.queue, t.key] })],
);

export type QueueRow = typeof queues.$inferSelect;
export type TaskRow = typeof tasks.$inferSelect;
