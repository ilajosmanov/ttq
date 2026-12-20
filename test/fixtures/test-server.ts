import { buildApp, type App } from '@tq/api/app';
import { createDb, type DbHandle } from '@tq/api/db/client';
import { createQueueClient, type QueueClient } from '@tq/harness/client';
import { createProducer, type Producer } from './producer';
import { createTestDatabase } from './test-database';

export interface TestServer {
  app: App;
  dbh: DbHandle;
  baseUrl: string;
  producer: Producer;
  worker(workerId: string): QueueClient;
  close(): Promise<void>;
}

export async function startTestServer(opts: { reaperIntervalMs?: number } = {}) {
  const database = await createTestDatabase();
  const dbh = createDb(database.url);
  const app = await buildApp({ db: dbh.db, ...opts }, { logger: false });
  const baseUrl = await app.listen({ host: '127.0.0.1', port: 0 });
  return {
    app,
    dbh,
    baseUrl,
    producer: createProducer(baseUrl),
    worker: (workerId: string) => createQueueClient({ baseUrl, workerId }),
    close: async () => {
      await app.close();
      await dbh.close();
      await database.drop();
    },
  };
}
