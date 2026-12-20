import { setTimeout as sleep } from 'node:timers/promises';
import type { QueueService } from './queue-service';

interface ReaperLog {
  info(details: object, message: string): void;
  error(details: object, message: string): void;
}

export function startReaper(queue: QueueService, intervalMs: number, log: ReaperLog) {
  const controller = new AbortController();

  const reapOnce = async () => {
    try {
      const reaped = await queue.reapExpiredLeases();
      if (reaped.length > 0) log.info({ reaped }, 'leases expired; tasks returned to ready or moved to the DLQ');
    } catch (err) {
      log.error({ err }, 'lease reaper pass failed; retrying next interval');
    }
  };

  const loop = async () => {
    while (!controller.signal.aborted) {
      await reapOnce();
      await sleep(intervalMs, undefined, { signal: controller.signal }).catch(() => undefined);
    }
  };

  const running = loop();

  return async () => {
    controller.abort();
    await running;
  };
}
