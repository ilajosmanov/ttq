import { existsSync } from 'node:fs';
import { hostname } from 'node:os';
import { createWorker } from '@tq/harness/worker';
import { pino } from 'pino';
import { httpHandler } from './handlers/http';
import { jsHandler } from './handlers/js';
import { createLlmHandler } from './handlers/llm/handler';
import { createAiSdkProvider } from './handlers/llm/ai-sdk-provider';
import { createFakeLlmProvider } from './handlers/llm/fake-provider';
import type { LlmProvider } from './handlers/llm/provider';

if (existsSync('.env')) process.loadEnvFile('.env');

const env = process.env;
const logger = pino({ level: env.LOG_LEVEL ?? 'info' });

const fakeLlm = createFakeLlmProvider();
const realLlm = createAiSdkProvider();
const llm: LlmProvider = {
  complete: async (request, signal) =>
    (request.model.startsWith('fake-') ? fakeLlm : realLlm).complete(request, signal),
};

const worker = createWorker({
  baseUrl: env.API_URL ?? 'http://127.0.0.1:4000',
  queue: env.QUEUE ?? 'default',
  workerId: env.WORKER_ID ?? `${hostname()}-${process.pid}`,
  concurrency: Number(env.CONCURRENCY ?? 4),
  logger,
})
  .register('llm', createLlmHandler(llm))
  .register('js', jsHandler)
  .register('http', httpHandler);

const shutdown = () => void worker.stop().finally(() => process.exit());
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);

await worker.start();
