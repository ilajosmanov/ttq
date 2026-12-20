import { PermanentError, RetryableError } from '@tq/harness/errors';
import { httpHandler } from '@tq/worker/handlers/http';
import { jsHandler } from '@tq/worker/handlers/js';
import { createLlmHandler } from '@tq/worker/handlers/llm';
import { createFakeLlmProvider } from '@tq/worker/handlers/llm/fake-provider';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { startHttpTarget, type HttpTarget } from './fixtures/http-target';
import { handlerContext, taskOf } from './fixtures/tasks';

describe('js handler', () => {
  const run = async (code: string, extra: { args?: unknown; timeoutMs?: number } = {}, ctx = handlerContext()) =>
    jsHandler(taskOf('js', { code, ...extra }), ctx);

  it('returns the script result, with args and await available', async () => {
    expect(await run('return args.a + args.b', { args: { a: 1, b: 2 } })).toBe(3);
    expect(await run('await null; return [1, { ok: true }]')).toEqual([1, { ok: true }]);
    expect(await run('const x = 1;')).toBeNull();
  });

  it('fails permanently on a SyntaxError or a throw', async () => {
    await expect(run('return (')).rejects.toThrow(PermanentError);
    await expect(run('return (')).rejects.toThrow(/SyntaxError/);
    await expect(run("throw new TypeError('bad input')")).rejects.toThrow(/TypeError: bad input/);
  });

  it('gives the script no process, require or fetch', async () => {
    expect(await run('return [typeof process, typeof require, typeof fetch]')).toEqual([
      'undefined',
      'undefined',
      'undefined',
    ]);
  });

  it('keeps the host process out of reach through the args it is given', async () => {
    const reach = "return args.nested.constructor.constructor('return typeof process')()";
    expect(await run(reach, { args: { nested: {} } })).toBe('undefined');
  });

  it('kills a script that runs past its timeout', async () => {
    await expect(run('for (;;) {}', { timeoutMs: 200 })).rejects.toThrow(/timed out after 200 ms/);
  });

  it('kills a script that exceeds the heap limit', async () => {
    await expect(run('const a = []; for (;;) a.push(new Array(1e6).fill(1));')).rejects.toThrow(PermanentError);
  });

  it('rejects a result that is not JSON-serialisable', async () => {
    await expect(run('return 10n')).rejects.toThrow(/BigInt/);
  });

  it('stops the script and rejects with the abort reason when the signal fires', async () => {
    const controller = new AbortController();
    const pending = run('for (;;) {}', { timeoutMs: 10_000 }, handlerContext(controller.signal));
    setTimeout(() => controller.abort('lease lost'), 100);
    await expect(pending).rejects.toBe('lease lost');
  });
});

describe('http handler', () => {
  let target: HttpTarget;
  beforeAll(async () => {
    target = await startHttpTarget();
  });
  afterAll(async () => target.close());

  const call = async (payload: Record<string, unknown>) =>
    httpHandler(taskOf('http', { method: 'POST', ...payload }), handlerContext());

  it('returns status, headers and the parsed JSON body, sending the task id as Idempotency-Key', async () => {
    const task = taskOf('http', { method: 'POST', url: `${target.url}/echo`, body: { n: 1 } });
    const result = await httpHandler(task, handlerContext());
    expect(result).toMatchObject({ status: 200, truncated: false, body: { path: '/echo', body: '{"n":1}' } });
    const sent = target.received.at(-1);
    expect(sent?.headers['idempotency-key']).toBe(task.id);
    expect(sent?.headers['content-type']).toBe('application/json');
  });

  it("keeps the payload's own Idempotency-Key", async () => {
    await call({ url: `${target.url}/echo`, headers: { 'Idempotency-Key': 'mine' } });
    expect(target.received.at(-1)?.headers['idempotency-key']).toBe('mine');
  });

  it('retries 5xx, 429 and 408, and fails other 4xx permanently', async () => {
    await expect(call({ url: `${target.url}/status/503` })).rejects.toThrow(RetryableError);
    await expect(call({ url: `${target.url}/status/429` })).rejects.toThrow(RetryableError);
    await expect(call({ url: `${target.url}/status/408` })).rejects.toThrow(RetryableError);
    await expect(call({ url: `${target.url}/status/404` })).rejects.toThrow(PermanentError);
  });

  it('retries a timeout and a refused connection', async () => {
    await expect(call({ url: `${target.url}/slow`, timeoutMs: 100 })).rejects.toThrow(/timed out after 100 ms/);
    await expect(call({ url: 'http://127.0.0.1:1/' })).rejects.toThrow(RetryableError);
  });

  it('caps the stored response body at 1 MB', async () => {
    const result = await call({ method: 'GET', url: `${target.url}/big` });
    expect(result).toMatchObject({ status: 200, truncated: true });
    expect(result).toHaveProperty('body.length', 1_000_000);
  });
});

describe('llm handler', () => {
  it('retries a call that runs past its timeout', async () => {
    const slow = createLlmHandler(createFakeLlmProvider({ latencyMs: 1_000 }));
    await expect(
      slow(taskOf('llm', { model: 'fake-echo', prompt: 'hi', timeoutMs: 50 }), handlerContext()),
    ).rejects.toThrow(/timed out after 50 ms/);
  });
});
