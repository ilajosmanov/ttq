import { PermanentError, RetryableError } from '@tq/harness/errors';
import type { Handler } from '@tq/harness/worker';

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_BODY_BYTES = 1_000_000;
const RETRYABLE_STATUS = new Set([408, 429]);

export interface HttpResult {
  status: number;
  headers: Record<string, string>;
  body: unknown;
  truncated: boolean;
}

export const httpHandler: Handler<'http'> = async (task, ctx) => {
  const { method, url, headers = {}, body, timeoutMs = DEFAULT_TIMEOUT_MS } = task.payload;
  const timeout = AbortSignal.timeout(timeoutMs);

  const outgoing = new Headers(headers);
  if (!outgoing.has('idempotency-key')) outgoing.set('idempotency-key', task.id);
  if (body !== undefined && typeof body !== 'string' && !outgoing.has('content-type')) {
    outgoing.set('content-type', 'application/json');
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: outgoing,
      body: body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body),
      signal: AbortSignal.any([ctx.signal, timeout]),
      redirect: 'follow',
    });
  } catch (err) {
    if (ctx.signal.aborted) throw ctx.signal.reason;
    if (timeout.aborted) throw new RetryableError(`${method} ${url} timed out after ${timeoutMs} ms`);
    throw new RetryableError(`${method} ${url} failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  const { text, truncated } = await readCapped(res);
  if (res.status >= 500 || RETRYABLE_STATUS.has(res.status)) {
    throw new RetryableError(`${method} ${url} answered ${res.status}`);
  }
  if (res.status >= 400) throw new PermanentError(`${method} ${url} answered ${res.status}`);

  const result: HttpResult = {
    status: res.status,
    headers: Object.fromEntries(res.headers),
    body: parseBody(text, res.headers.get('content-type'), truncated),
    truncated,
  };
  return result;
};

async function readCapped(res: Response) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    chunks.push(chunk);
    size += chunk.byteLength;
    if (size > MAX_BODY_BYTES) break;
  }
  const truncated = size > MAX_BODY_BYTES;
  return { text: Buffer.concat(chunks).subarray(0, MAX_BODY_BYTES).toString('utf8'), truncated };
}

function parseBody(text: string, contentType: string | null, truncated: boolean) {
  if (truncated || !contentType?.includes('json')) return text;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
