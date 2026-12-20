import { type Column, sql, type SQL } from 'drizzle-orm';

export const clock = {
  now: sql`now()`,
  plusMs: (ms: SQL | Column | number) => sql`now() + ${ms} * interval '1 millisecond'`,
};
