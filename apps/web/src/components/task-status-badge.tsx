import type { Task } from '@tq/shared/api';
import { cn } from 'cn';
import { Badge } from '@/components/ui/badge';

const STATUSES = {
  ready: { label: 'Ready', className: 'border-sky-200 bg-sky-50 text-sky-700' },
  delayed: { label: 'Delayed', className: 'border-amber-200 bg-amber-50 text-amber-700' },
  in_flight: { label: 'In flight', className: 'border-violet-200 bg-violet-50 text-violet-700' },
  succeeded: { label: 'Succeeded', className: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
  dlq: { label: 'Dead-lettered', className: 'border-red-200 bg-red-50 text-red-700' },
} satisfies Record<Task['status'] | 'delayed', { label: string; className: string }>;

export function TaskStatusBadge({ task, now }: { task: Task; now: number }) {
  const delayed = task.status === 'ready' && Date.parse(task.runAt) > now;
  const { label, className } = STATUSES[delayed ? 'delayed' : task.status];
  return (
    <Badge variant="outline" className={cn(className)}>
      {label}
    </Badge>
  );
}
