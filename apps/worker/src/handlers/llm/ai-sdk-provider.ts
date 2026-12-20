import { anthropic } from '@ai-sdk/anthropic';
import type { LlmPayload } from '@tq/shared/payloads';
import { APICallError, generateText, InvalidPromptError, type LanguageModel, LoadAPIKeyError } from 'ai';
import { LlmProviderError } from './provider';

const DEFAULT_MAX_OUTPUT_TOKENS = 16_000;

export function createAiSdkProvider(
  resolveModel: (modelId: string) => LanguageModel = (modelId) => anthropic(modelId),
) {
  return {
    async complete(request: LlmPayload, signal: AbortSignal) {
      try {
        const result = await generateText({
          model: resolveModel(request.model),
          ...toPrompt(request),
          maxOutputTokens: request.maxTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
          maxRetries: 0,
          abortSignal: signal,
        });
        if (result.finishReason === 'content-filter') {
          throw new LlmProviderError(
            `model declined to answer (${result.rawFinishReason ?? 'content-filter'})`,
            'refused',
          );
        }
        return {
          model: result.finalStep.response.modelId,
          text: result.text,
          usage: { inputTokens: result.usage.inputTokens ?? 0, outputTokens: result.usage.outputTokens ?? 0 },
          stopReason: result.rawFinishReason ?? result.finishReason,
        };
      } catch (err) {
        throw signal.aborted ? err : classify(err);
      }
    },
  };
}

function toPrompt(request: LlmPayload) {
  if (request.prompt !== undefined) return { prompt: request.prompt };
  const messages = request.messages ?? [];
  const instructions = messages
    .filter((m) => m.role === 'system')
    .map((m) => m.content)
    .join('\n\n');
  const dialogue = messages.flatMap((m) => (m.role === 'system' ? [] : [{ role: m.role, content: m.content }]));
  return instructions === '' ? { messages: dialogue } : { instructions, messages: dialogue };
}

function classify(err: unknown) {
  if (err instanceof LlmProviderError) return err;
  if (LoadAPIKeyError.isInstance(err)) return new LlmProviderError(err.message, 'auth');
  if (InvalidPromptError.isInstance(err)) return new LlmProviderError(err.message, 'bad_request');
  if (APICallError.isInstance(err)) {
    return new LlmProviderError(err.message, failureKind(err.statusCode, err.isRetryable), err.statusCode);
  }
  return err;
}

function failureKind(status: number | undefined, isRetryable: boolean) {
  if (status === undefined) return isRetryable ? 'network' : 'bad_request';
  if (status === 429) return 'rate_limited';
  if (status === 503 || status === 529) return 'overloaded';
  if (status === 408) return 'timeout';
  if (status === 401 || status === 403) return 'auth';
  if (status >= 500) return 'server';
  return 'bad_request';
}
