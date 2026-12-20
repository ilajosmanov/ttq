import { and, eq, gt, lte, type Column, type SQL } from 'drizzle-orm';
import type { Db } from './client';
import { clock } from './clock';
import { queues, tasks } from './schema';

export const queueRepository = {
  async ensure(db: Db, name: string) {
    await db.insert(queues).values({ name }).onConflictDoNothing();
    const queue = await db.query.queues.findFirst({ where: { name } });
    if (queue === undefined) throw new Error(`Queue ${name} is missing right after it was ensured`);
    return queue;
  },

  find(db: Db, name: string) {
    return db.query.queues.findFirst({ where: { name } });
  },

  stats(db: Db, only?: string) {
    const count = (queue: Column, condition: SQL | undefined) =>
      db.$count(tasks, and(eq(tasks.queue, queue), condition));
    return db.query.queues.findMany({
      columns: { name: true },
      where: only === undefined ? {} : { name: only },
      orderBy: { name: 'asc' },
      extras: {
        ready: (queue) => count(queue.name, and(eq(tasks.status, 'ready'), lte(tasks.runAt, clock.now))),
        delayed: (queue) => count(queue.name, and(eq(tasks.status, 'ready'), gt(tasks.runAt, clock.now))),
        inFlight: (queue) => count(queue.name, eq(tasks.status, 'in_flight')),
        dlq: (queue) => count(queue.name, eq(tasks.status, 'dlq')),
        succeeded: (queue) => count(queue.name, eq(tasks.status, 'succeeded')),
      },
    });
  },
};
