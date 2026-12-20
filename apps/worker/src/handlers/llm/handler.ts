import { PermanentError, RetryableError } from '@tq/harness/errors';
import type { Handler } from '@tq/harness/worker';
import { type LlmFailureKind, LlmProviderError, type LlmProvider } from './provider';

const DEFAULT_TIMEOUT_MS = 60_000;
const RETRYABLE: ReadonlySet<LlmFailureKind> = new Set(['rate_limited', 'overloaded', 'server', 'network', 'timeout']);

export function createLlmHandler(provider: LlmProvider) {
  const handler: Handler<'llm'> = async (task, ctx) => {
    const { timeoutMs = DEFAULT_TIMEOUT_MS } = task.payload;
    const timeout = AbortSignal.timeout(timeoutMs);
    try {
      return await provider.complete(task.payload, AbortSignal.any([ctx.signal, timeout]));
    } catch (err) {
      if (ctx.signal.aborted) throw ctx.signal.reason;
      if (timeout.aborted) throw new RetryableError(`LLM call timed out after ${timeoutMs} ms`);
      if (err instanceof LlmProviderError) {
        const message = `LLM ${err.kind}${err.status === undefined ? '' : ` (${err.status})`}: ${err.message}`;
        throw RETRYABLE.has(err.kind) ? new RetryableError(message) : new PermanentError(message);
      }
      throw err;
    }
  };
  return handler;
}
