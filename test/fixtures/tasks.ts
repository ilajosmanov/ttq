import { randomUUID } from 'node:crypto';
import { Task, type TaskOf } from '@tq/shared/api';
import type { TaskType } from '@tq/shared/payloads';

export const jsTask = (code = 'return 1') => ({ type: 'js' as const, payload: { code } });

const isOfType = <T extends TaskType>(task: Task, type: T): task is TaskOf<T> => task.type === type;

export function taskOf<T extends TaskType>(type: T, payload: unknown) {
  const now = new Date().toISOString();
  const task = Task.parse({
    id: randomUUID(),
    queue: 'unit',
    type,
    payload,
    status: 'in_flight',
    attempts: 1,
    maxAttempts: 5,
    runAt: now,
    leaseOwner: 'unit-worker',
    leaseUntil: now,
    result: null,
    lastError: null,
    dedupeKey: null,
    createdAt: now,
    updatedAt: now,
    completedAt: null,
    dlqAt: null,
  });
  if (!isOfType(task, type)) throw new Error(`Built a ${task.type} task, wanted ${type}`);
  return task;
}

export const handlerContext = (signal = new AbortController().signal) => ({ signal, workerId: 'unit-worker' });
