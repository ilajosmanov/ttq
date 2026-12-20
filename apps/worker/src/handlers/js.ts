import { Worker } from 'node:worker_threads';
import { PermanentError } from '@tq/harness/errors';
import type { Handler } from '@tq/harness/worker';
import { z } from 'zod';

const DEFAULT_TIMEOUT_MS = 5_000;
const HEAP_LIMIT_MB = 64;

const THREAD_URL = new URL('./js-thread.ts', import.meta.url);

const ThreadMessage = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), json: z.string() }),
  z.object({ ok: z.literal(false), name: z.string(), message: z.string() }),
]);

export const jsHandler: Handler<'js'> = async (task, ctx) => {
  const { code, args, timeoutMs = DEFAULT_TIMEOUT_MS } = task.payload;
  const thread = new Worker(THREAD_URL, {
    workerData: { code, argsJson: args === undefined ? undefined : JSON.stringify(args) },
    resourceLimits: { maxOldGenerationSizeMb: HEAP_LIMIT_MB, maxYoungGenerationSizeMb: 16 },
  });

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (outcome: { value: unknown } | { error: unknown }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      ctx.signal.removeEventListener('abort', onAbort);
      void thread.terminate();
      if ('error' in outcome) reject(outcome.error);
      else resolve(outcome.value);
    };
    const onAbort = () => finish({ error: ctx.signal.reason });
    const timer = setTimeout(
      () => finish({ error: new PermanentError(`Script timed out after ${timeoutMs} ms`) }),
      timeoutMs,
    );
    ctx.signal.addEventListener('abort', onAbort, { once: true });

    thread.once('message', (raw: unknown) => {
      const message = ThreadMessage.safeParse(raw);
      if (!message.success) finish({ error: new PermanentError('Script thread sent an unexpected message') });
      else if (message.data.ok) finish({ value: JSON.parse(message.data.json) });
      else finish({ error: new PermanentError(`${message.data.name}: ${message.data.message}`) });
    });
    thread.once('error', (err) => finish({ error: new PermanentError(`Script thread failed: ${err.message}`) }));
    thread.once('exit', (exitCode) =>
      finish({ error: new PermanentError(`Script thread exited (code ${exitCode}) without a result`) }),
    );
  });
};
