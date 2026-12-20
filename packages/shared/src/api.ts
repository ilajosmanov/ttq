import { z } from 'zod';
import { HttpPayload, JsPayload, LlmPayload, type TaskType } from './payloads';

export const WORKER_ID_HEADER = 'x-worker-id';

export const TASK_STATUSES = ['ready', 'in_flight', 'succeeded', 'dlq'] as const;
export const TaskStatus = z.enum(TASK_STATUSES);
export type TaskStatus = z.infer<typeof TaskStatus>;

const workerId = z.string().min(1).max(200);

export const QueueParams = z.object({
  name: z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/, 'Queue names are 1-64 chars of [A-Za-z0-9_.-]'),
});

export const TaskParams = z.object({ id: z.uuid() });

export const WorkerIdHeaders = z.object({ [WORKER_ID_HEADER]: workerId });

const pageQuery = {
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z
    .string()
    .regex(/^\d+_[0-9a-f-]{36}$/, 'Use the nextCursor from a previous page')
    .optional(),
};

export const DlqQuery = z.object(pageQuery);
export type DlqQuery = z.infer<typeof DlqQuery>;

export const TaskListQuery = z.object({ ...pageQuery, status: TaskStatus.optional() });
export type TaskListQuery = z.infer<typeof TaskListQuery>;

const enqueueOptions = {
  delay: z
    .int()
    .min(0)
    .max(7 * 24 * 3600 * 1000)
    .optional(),
  dedupeKey: z.string().min(1).max(200).optional(),
};

export const EnqueueBody = z.discriminatedUnion('type', [
  z.object({ type: z.literal('llm'), payload: LlmPayload, ...enqueueOptions }),
  z.object({ type: z.literal('js'), payload: JsPayload, ...enqueueOptions }),
  z.object({ type: z.literal('http'), payload: HttpPayload, ...enqueueOptions }),
]);
export type EnqueueBody = z.infer<typeof EnqueueBody>;

export const ClaimBody = z.object({ workerId: workerId.optional(), max: z.int().min(1).max(100) });
export type ClaimBody = z.infer<typeof ClaimBody>;

const fencingToken = { attempt: z.int().min(1) };

export const AckBody = z.object({ ...fencingToken, result: z.unknown().optional() });
export type AckBody = z.infer<typeof AckBody>;

export const NackBody = z.object({
  ...fencingToken,
  reason: z.string().min(1).max(10_000),
  retryable: z.boolean().default(true),
});
export type NackBody = z.input<typeof NackBody>;

export const ReleaseBody = z.object({ ...fencingToken, reason: z.string().min(1).max(10_000) });
export type ReleaseBody = z.infer<typeof ReleaseBody>;

export const ExtendBody = z.object({ ...fencingToken, workerId: workerId.optional() });
export type ExtendBody = z.infer<typeof ExtendBody>;

const timestamp = z.iso.datetime({ offset: true });

const taskFields = {
  id: z.uuid(),
  queue: z.string(),
  status: TaskStatus,
  attempts: z.int(),
  maxAttempts: z.int(),
  runAt: timestamp,
  leaseOwner: z.string().nullable(),
  leaseUntil: timestamp.nullable(),
  result: z.unknown(),
  lastError: z.string().nullable(),
  dedupeKey: z.string().nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
  completedAt: timestamp.nullable(),
  dlqAt: timestamp.nullable(),
};

export const Task = z.discriminatedUnion('type', [
  z.object({ ...taskFields, type: z.literal('llm'), payload: LlmPayload }),
  z.object({ ...taskFields, type: z.literal('js'), payload: JsPayload }),
  z.object({ ...taskFields, type: z.literal('http'), payload: HttpPayload }),
]);
export type Task = z.infer<typeof Task>;
export type TaskOf<T extends TaskType> = Extract<Task, { type: T }>;

export const TaskResponse = z.object({ task: Task });
export type TaskResponse = z.infer<typeof TaskResponse>;

export const EnqueueResponse = z.object({ task: Task, deduplicated: z.boolean() });
export type EnqueueResponse = z.infer<typeof EnqueueResponse>;

export const ClaimResponse = z.object({ tasks: z.array(Task), leaseMs: z.int().positive() });
export type ClaimResponse = z.infer<typeof ClaimResponse>;

export const ExtendResponse = z.object({ leaseUntil: timestamp });
export type ExtendResponse = z.infer<typeof ExtendResponse>;

export const QueueStats = z.object({
  ready: z.int(),
  delayed: z.int(),
  inFlight: z.int(),
  dlq: z.int(),
  succeeded: z.int(),
});
export type QueueStats = z.infer<typeof QueueStats>;

export const QueueListResponse = z.object({
  queues: z.array(z.object({ name: z.string(), stats: QueueStats })),
});
export type QueueListResponse = z.infer<typeof QueueListResponse>;

export const TaskPage = z.object({ items: z.array(Task), nextCursor: z.string().nullable() });
export type TaskPage = z.infer<typeof TaskPage>;

export const ERROR_CODES = [
  'VALIDATION_ERROR',
  'NOT_FOUND',
  'LEASE_LOST',
  'INVALID_STATE',
  'INTERNAL',
  'NOT_IMPLEMENTED',
] as const;
export const ErrorCode = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof ErrorCode>;

export const ApiErrorBody = z.object({
  error: z.object({ code: ErrorCode, message: z.string(), details: z.unknown().optional() }),
});
export type ApiErrorBody = z.infer<typeof ApiErrorBody>;
