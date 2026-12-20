import { z } from 'zod';

const Env = z.object({
  DATABASE_URL: z.string().default('postgres://tq:tq@localhost:5433/tq'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  REAPER_INTERVAL_MS: z.coerce.number().int().positive().default(1_000),
});

export type Config = z.infer<typeof Env>;

export const loadConfig = (env: NodeJS.ProcessEnv = process.env) => Env.parse(env);
