import { createServer, type IncomingHttpHeaders } from 'node:http';

interface ReceivedRequest {
  method: string;
  path: string;
  headers: IncomingHttpHeaders;
  body: string;
}

export interface HttpTarget {
  url: string;
  received: ReceivedRequest[];
  close(): Promise<void>;
}

export async function startHttpTarget(opts: { delayMs?: number } = {}) {
  const received: ReceivedRequest[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk: Buffer) => {
      body += chunk.toString('utf8');
    });
    req.on('end', () => {
      const path = req.url ?? '/';
      received.push({ method: req.method ?? '', path, headers: req.headers, body });
      const status = Number(/^\/status\/(\d{3})$/.exec(path)?.[1] ?? 200);
      const respond = () => {
        if (path === '/big') {
          res.writeHead(200, { 'content-type': 'text/plain' }).end('x'.repeat(2_000_000));
          return;
        }
        res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ path, body }));
      };
      setTimeout(respond, path === '/slow' ? 5_000 : (opts.delayMs ?? 0));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('HTTP target has no TCP address');
  return {
    url: `http://127.0.0.1:${address.port}`,
    received,
    close: async () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
