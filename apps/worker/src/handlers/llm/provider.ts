import type { LlmPayload } from '@tq/shared/payloads';

export interface LlmCompletion {
  model: string;
  text: string;
  usage: { inputTokens: number; outputTokens: number };
  stopReason: string;
}

export interface LlmProvider {
  complete(request: LlmPayload, signal: AbortSignal): Promise<LlmCompletion>;
}

export type LlmFailureKind =
  | 'rate_limited'
  | 'overloaded'
  | 'server'
  | 'network'
  | 'timeout'
  | 'bad_request'
  | 'auth'
  | 'refused';

export class LlmProviderError extends Error {
  override readonly name = 'LlmProviderError';

  constructor(
    message: string,
    readonly kind: LlmFailureKind,
    readonly status?: number,
  ) {
    super(message);
  }
}
