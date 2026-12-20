import { buildApp } from './app';
import { loadConfig } from './config';
import { createDb } from './db/client';
import { createLogger } from './log';

const config = loadConfig();
const log = createLogger(config);
const dbh = createDb(config.DATABASE_URL);
const app = await buildApp({ db: dbh.db, reaperIntervalMs: config.REAPER_INTERVAL_MS }, { loggerInstance: log });

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'shutting down');
  await app.close();
  await dbh.close();
  process.exit(0);
};
process.once('SIGINT', (signal) => void shutdown(signal));
process.once('SIGTERM', (signal) => void shutdown(signal));

await app.listen({ host: config.HOST, port: config.PORT });
