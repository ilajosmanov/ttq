import type { Logger } from '@tq/harness/worker';

export const silentLogger: Logger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

export interface Run {
  taskId: string;
  workerId: string;
  start: number;
  end: number;
}

export function overlappingRuns(runs: Run[]) {
  const byTask = new Map<string, Run[]>();
  for (const run of runs) byTask.set(run.taskId, [...(byTask.get(run.taskId) ?? []), run]);
  const overlaps: [Run, Run][] = [];
  for (const taskRuns of byTask.values()) {
    const sorted = taskRuns.toSorted((a, b) => a.start - b.start);
    for (let i = 1; i < sorted.length; i++) {
      const [previous, next] = [sorted[i - 1], sorted[i]];
      if (previous !== undefined && next !== undefined && next.start < previous.end) overlaps.push([previous, next]);
    }
  }
  return overlaps;
}
