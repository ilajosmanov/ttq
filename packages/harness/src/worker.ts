import { setTimeout as sleep } from 'node:timers/promises';
import type { ClaimResponse, Task, TaskOf } from '@tq/shared/api';
import type { TaskType } from '@tq/shared/payloads';
import { ApiRequestError, createQueueClient } from './client';
import { errorMessage, isRetryable, PermanentError } from './errors';

export interface HandlerContext {
  signal: AbortSignal;
  workerId: string;
}

export type Handler<T extends TaskType> = (task: TaskOf<T>, ctx: HandlerContext) => Promise<unknown>;

export interface Logger {
  info(details: object, message: string): void;
  warn(details: object, message: string): void;
  error(details: object, message: string): void;
}

export interface WorkerOptions {
  baseUrl: string;
  queue: string;
  workerId: string;
  logger: Logger;
  concurrency?: number;
  pollIntervalMs?: number;
  shutdownGraceMs?: number;
  fetch?: typeof fetch;
}

export interface Worker {
  register<T extends TaskType>(type: T, handler: Handler<T>): Worker;
  start(): Promise<void>;
  stop(): Promise<void>;
}

type Dispatch = (task: Task, ctx: HandlerContext) => Promise<unknown>;

type Outcome = { ok: true; result: unknown } | { ok: false; error: unknown };

const LEASE_LOST = 'lease lost';
const SHUTDOWN = 'worker shutting down';

const isTaskOf = <T extends TaskType>(task: Task, type: T): task is TaskOf<T> => task.type === type;

const leaseIsGone = (err: unknown) => err instanceof ApiRequestError && (err.status === 409 || err.status === 404);

export function createWorker(options: WorkerOptions) {
  const { queue, workerId, logger } = options;
  const concurrency = options.concurrency ?? 4;
  const pollIntervalMs = options.pollIntervalMs ?? 500;
  const shutdownGraceMs = options.shutdownGraceMs ?? 10_000;
  const client = createQueueClient({
    baseUrl: options.baseUrl,
    workerId,
    ...(options.fetch && { fetch: options.fetch }),
  });

  const handlers = new Map<TaskType, Dispatch>();
  const running = new Map<string, { controller: AbortController; done: Promise<void> }>();
  const idle = createIdleWait();
  let stopping = false;
  let loop: Promise<void> | undefined;

  async function claimLoop() {
    while (!stopping) {
      const free = concurrency - running.size;
      if (free === 0) {
        await idle.wait(pollIntervalMs);
        continue;
      }
      let claimed: ClaimResponse;
      try {
        claimed = await client.claim(queue, free);
      } catch (err) {
        logger.warn({ queue, error: errorMessage(err) }, 'claim failed; retrying after the poll interval');
        await idle.wait(pollIntervalMs);
        continue;
      }
      for (const task of claimed.tasks) track(task, claimed.leaseMs);
      if (claimed.tasks.length < free) await idle.wait(pollIntervalMs);
    }
  }

  function track(task: Task, leaseMs: number) {
    const controller = new AbortController();
    const done = processTask(task, leaseMs, controller).finally(() => {
      running.delete(task.id);
      idle.wake();
    });
    running.set(task.id, { controller, done });
  }

  async function processTask(task: Task, leaseMs: number, controller: AbortController) {
    const about = { taskId: task.id, type: task.type, attempt: task.attempts };
    const heartbeat = setInterval(() => {
      client.extend(task.id, task.attempts).catch((err: unknown) => {
        if (leaseIsGone(err)) controller.abort(LEASE_LOST);
        else logger.warn({ ...about, error: errorMessage(err) }, 'lease renewal failed; will retry next beat');
      });
    }, leaseMs / 3);
    controller.signal.addEventListener('abort', () => clearInterval(heartbeat), { once: true });

    let outcome: Outcome;
    try {
      outcome = { ok: true, result: await dispatch(task, { signal: controller.signal, workerId }) };
    } catch (error) {
      outcome = { ok: false, error };
    } finally {
      clearInterval(heartbeat);
    }

    if (controller.signal.reason === LEASE_LOST) {
      logger.warn(about, 'lease lost while running; dropping the outcome, the task belongs to another attempt now');
      return;
    }
    await report(task, outcome, controller.signal.reason === SHUTDOWN, about);
  }

  async function dispatch(task: Task, ctx: HandlerContext) {
    const handler = handlers.get(task.type);
    if (handler === undefined) throw new PermanentError(`No handler registered for task type "${task.type}"`);
    return handler(task, ctx);
  }

  async function settle(task: Task, outcome: Outcome, shuttingDown: boolean) {
    const attempt = task.attempts;
    if (outcome.ok) return client.ack(task.id, { attempt, result: outcome.result });
    if (shuttingDown) return client.release(task.id, { attempt, reason: SHUTDOWN });
    return client.nack(task.id, {
      attempt,
      reason: errorMessage(outcome.error),
      retryable: isRetryable(outcome.error),
    });
  }

  async function report(task: Task, outcome: Outcome, shuttingDown: boolean, about: object) {
    try {
      const { task: settled } = await settle(task, outcome, shuttingDown);
      logger.info({ ...about, status: settled.status }, 'outcome reported');
    } catch (err) {
      if (leaseIsGone(err)) logger.warn(about, 'lease lost before the outcome was reported; dropping it');
      else logger.error({ ...about, error: errorMessage(err) }, 'could not report the outcome; the lease will expire');
    }
  }

  const worker: Worker = {
    register(type, handler) {
      if (handlers.has(type)) throw new Error(`Handler for "${type}" already registered`);
      handlers.set(type, async (task, ctx) => {
        if (!isTaskOf(task, type)) throw new PermanentError(`Task ${task.id} is "${task.type}", not "${type}"`);
        return handler(task, ctx);
      });
      return worker;
    },

    async start() {
      if (loop !== undefined) throw new Error('Worker already started');
      logger.info({ queue, workerId, concurrency, types: [...handlers.keys()] }, 'worker started');
      loop = claimLoop();
      return loop;
    },

    async stop() {
      if (loop === undefined || stopping) return;
      stopping = true;
      idle.wake();
      await loop;

      const inProgress = () => [...running.values()].map(async (r) => r.done);
      if (!(await settlesWithin(inProgress(), shutdownGraceMs))) {
        for (const { controller } of running.values()) controller.abort(SHUTDOWN);
        if (!(await settlesWithin(inProgress(), shutdownGraceMs))) {
          logger.warn(
            { queue, workerId, taskIds: [...running.keys()] },
            'handlers ignored the abort; their leases will expire and the reaper will hand the tasks back',
          );
        }
      }
      logger.info({ queue, workerId }, 'worker stopped');
    },
  };
  return worker;
}

async function settlesWithin(work: Promise<unknown>[], ms: number) {
  const timer = new AbortController();
  const settled = await Promise.race([
    Promise.allSettled(work).then(() => true),
    sleep(ms, false, { signal: timer.signal }).catch(() => false),
  ]);
  timer.abort();
  return settled;
}

function createIdleWait() {
  let controller = new AbortController();
  return {
    async wait(ms: number) {
      controller = new AbortController();
      await sleep(ms, undefined, { signal: controller.signal }).catch(() => undefined);
    },
    wake() {
      controller.abort();
    },
  };
}
