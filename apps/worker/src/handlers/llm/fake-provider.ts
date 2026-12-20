import { setTimeout as sleep } from 'node:timers/promises';
import type { LlmPayload } from '@tq/shared/payloads';
import { type LlmFailureKind, LlmProviderError } from './provider';

const FAILURES: Record<string, { kind: LlmFailureKind; status: number }> = {
  'fake-rate-limited': { kind: 'rate_limited', status: 429 },
  'fake-overloaded': { kind: 'overloaded', status: 529 },
  'fake-bad-request': { kind: 'bad_request', status: 400 },
};

export function createFakeLlmProvider(opts: { latencyMs?: number } = {}) {
  return {
    async complete(request: LlmPayload, signal: AbortSignal) {
      await sleep(opts.latencyMs ?? 50, undefined, { signal });
      const failure = FAILURES[request.model];
      if (failure !== undefined) throw new LlmProviderError(`simulated ${failure.kind}`, failure.kind, failure.status);
      if (!request.model.startsWith('fake')) {
        throw new LlmProviderError(`unknown model "${request.model}"; the fake provider serves fake-*`, 'bad_request');
      }
      const input = request.prompt ?? request.messages?.map((m) => m.content).join('\n') ?? '';
      const text = `echo: ${input}`;
      return {
        model: request.model,
        text,
        usage: { inputTokens: input.split(/\s+/).length, outputTokens: text.split(/\s+/).length },
        stopReason: 'end_turn',
      };
    },
  };
}
