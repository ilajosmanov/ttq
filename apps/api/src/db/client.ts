import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { relations } from './relations';

export function createDb(connectionString: string, options: { max?: number } = {}) {
  const pool = new pg.Pool({ connectionString, max: options.max ?? 20 });
  const db = drizzle({ client: pool, relations });
  return { db, pool, close: async () => pool.end() };
}

export type DbHandle = ReturnType<typeof createDb>;
export type Db = DbHandle['db'];
