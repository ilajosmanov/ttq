import { randomUUID } from 'node:crypto';
import type { DbHandle } from '@tq/api/db/client';

export interface QueuePolicy {
  maxAttempts?: number;
  backoffBaseMs?: number;
  backoffMaxMs?: number;
  leaseMs?: number;
  dedupeWindowMs?: number;
}

export const uniqueQueue = () => `q-${randomUUID().slice(0, 8)}`;

export async function createQueue(dbh: DbHandle, policy: QueuePolicy = {}) {
  const name = uniqueQueue();
  await dbh.pool.query(
    `INSERT INTO queues (name, max_attempts, backoff_base_ms, backoff_max_ms, lease_ms, dedupe_window_ms)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      name,
      policy.maxAttempts ?? 5,
      policy.backoffBaseMs ?? 0,
      policy.backoffMaxMs ?? policy.backoffBaseMs ?? 0,
      policy.leaseMs ?? 30_000,
      policy.dedupeWindowMs ?? 3_600_000,
    ],
  );
  return name;
}
