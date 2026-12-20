import { PermanentError, RetryableError } from '@tq/harness/errors';
import { createLlmHandler } from '@tq/worker/handlers/llm';
import { createAiSdkProvider } from '@tq/worker/handlers/llm/ai-sdk-provider';
import { APICallError } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { handlerContext, taskOf } from './fixtures/tasks';

type GenerateResult = Awaited<ReturnType<MockLanguageModelV4['doGenerate']>>;

const answer = (text: string, raw = 'end_turn', unified: GenerateResult['finishReason']['unified'] = 'stop') =>
  ({
    content: [{ type: 'text', text }],
    finishReason: { unified, raw },
    usage: {
      inputTokens: { total: 12, noCache: 12, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 5, text: 5, reasoning: 0 },
    },
    warnings: [],
  }) satisfies GenerateResult;

const failingWith = (statusCode: number) =>
  new MockLanguageModelV4({
    doGenerate: async () => {
      throw new APICallError({
        message: `HTTP ${statusCode}`,
        url: 'https://api.anthropic.com/v1/messages',
        requestBodyValues: {},
        statusCode,
        isRetryable: statusCode === 429 || statusCode >= 500,
      });
    },
  });

const run = async (model: MockLanguageModelV4, payload: Record<string, unknown> = { prompt: 'hi' }) =>
  createLlmHandler(createAiSdkProvider(() => model))(
    taskOf('llm', { model: 'claude-opus-5-5', ...payload }),
    handlerContext(),
  );

describe('llm handler over the AI SDK', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns text, usage and the provider stop reason, with a 16k output cap by default', async () => {
    const model = new MockLanguageModelV4({ modelId: 'claude-opus-5-5', doGenerate: answer('Paris') });
    expect(await run(model)).toEqual({
      model: 'claude-opus-5-5',
      text: 'Paris',
      usage: { inputTokens: 12, outputTokens: 5 },
      stopReason: 'end_turn',
    });
    expect(model.doGenerateCalls[0]?.maxOutputTokens).toBe(16_000);
  });

  it('sends system messages as instructions and keeps the dialogue order', async () => {
    const model = new MockLanguageModelV4({ doGenerate: answer('ok') });
    await run(model, {
      maxTokens: 256,
      messages: [
        { role: 'system', content: 'Be terse.' },
        { role: 'user', content: 'Capital of France?' },
        { role: 'assistant', content: 'Paris.' },
        { role: 'user', content: 'And Italy?' },
      ],
    });
    const call = model.doGenerateCalls[0];
    expect(call?.maxOutputTokens).toBe(256);
    expect(call?.prompt.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(call?.prompt[0]).toMatchObject({ role: 'system', content: 'Be terse.' });
  });

  it('leaves retries to the queue: one provider call, rate limits and overload are retryable', async () => {
    const rateLimited = failingWith(429);
    await expect(run(rateLimited)).rejects.toThrow(RetryableError);
    await expect(run(rateLimited)).rejects.toThrow(/rate_limited \(429\)/);
    expect(rateLimited.doGenerateCalls).toHaveLength(2);
    await expect(run(failingWith(529))).rejects.toThrow(/overloaded \(529\)/);
    await expect(run(failingWith(500))).rejects.toThrow(RetryableError);
  });

  it('fails bad requests, auth errors and refusals permanently', async () => {
    await expect(run(failingWith(400))).rejects.toThrow(PermanentError);
    await expect(run(failingWith(401))).rejects.toThrow(/auth \(401\)/);
    const refusing = new MockLanguageModelV4({ doGenerate: answer('', 'refusal', 'content-filter') });
    await expect(run(refusing)).rejects.toThrow(/refused.*declined/);
  });

  it('fails permanently when ANTHROPIC_API_KEY is missing, without calling the network', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', undefined);
    const handler = createLlmHandler(createAiSdkProvider());
    await expect(handler(taskOf('llm', { model: 'claude-opus-5-5', prompt: 'hi' }), handlerContext())).rejects.toThrow(
      PermanentError,
    );
  });
});
