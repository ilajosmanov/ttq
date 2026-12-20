import { ApiErrorBody, WORKER_ID_HEADER } from '@tq/shared/api';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { startTestServer, type TestServer } from './fixtures/test-server';

describe('api smoke', () => {
  let server: TestServer;
  beforeAll(async () => {
    server = await startTestServer();
  });
  afterAll(async () => server.close());

  const post = async (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${server.baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  const errorOf = async (res: Response) => ApiErrorBody.parse(await res.json()).error;

  it('reports healthy against the migrated database', async () => {
    const res = await fetch(`${server.baseUrl}/healthz`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it('publishes an OpenAPI spec generated from the route schemas', async () => {
    const spec: unknown = await (await fetch(`${server.baseUrl}/docs/json`)).json();
    expect(spec).toMatchObject({
      openapi: '3.1.0',
      paths: {
        '/queues/{name}/tasks': { post: expect.any(Object) },
        '/queues/{name}/dlq': { get: expect.any(Object) },
        '/tasks/{id}/ack': { post: expect.any(Object) },
        '/queues/{name}/claim': {
          post: {
            parameters: expect.arrayContaining([
              expect.objectContaining({ in: 'header', name: WORKER_ID_HEADER, required: true }),
            ]),
          },
        },
      },
    });
  });

  it('rejects an invalid enqueue with a VALIDATION_ERROR body', async () => {
    const res = await post('/queues/default/tasks', { type: 'http', payload: { method: 'GET', url: 'ftp://x' } });
    expect(res.status).toBe(400);
    const error = await errorOf(res);
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.details).toBeInstanceOf(Array);
  });

  it('requires the X-Worker-Id header on worker calls', async () => {
    const res = await post('/queues/default/claim', { max: 1 });
    expect(res.status).toBe(400);
    expect((await errorOf(res)).code).toBe('VALIDATION_ERROR');
  });

  it('rejects a body workerId that disagrees with the header', async () => {
    const res = await post('/queues/default/claim', { workerId: 'a', max: 1 }, { 'x-worker-id': 'b' });
    expect(res.status).toBe(400);
  });

  it('returns NOT_FOUND in the same shape for unknown routes', async () => {
    const res = await fetch(`${server.baseUrl}/nope`);
    expect(res.status).toBe(404);
    expect((await errorOf(res)).code).toBe('NOT_FOUND');
  });
});
