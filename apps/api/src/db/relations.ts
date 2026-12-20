import { defineRelations } from 'drizzle-orm';
import * as schema from './schema';

export const relations = defineRelations(schema, (r) => ({
  dedupeKeys: {
    task: r.one.tasks({ from: r.dedupeKeys.taskId, to: r.tasks.id, optional: false }),
  },
}));
