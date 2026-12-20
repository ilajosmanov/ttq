import type { QueueStats } from '@tq/shared/api';
import { CircleCheck, Clock, Inbox, LoaderCircle, type LucideIcon, OctagonX } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from 'cn';

interface State {
  key: keyof QueueStats;
  label: string;
  hint: string;
  icon: LucideIcon;
  tone: string;
  bar: string;
}

const STATES: readonly State[] = [
  {
    key: 'ready',
    label: 'Ready',
    hint: 'Waiting for a worker',
    icon: Inbox,
    tone: 'bg-sky-50 text-sky-600',
    bar: 'bg-sky-500',
  },
  {
    key: 'delayed',
    label: 'Delayed',
    hint: 'Scheduled or backing off',
    icon: Clock,
    tone: 'bg-amber-50 text-amber-600',
    bar: 'bg-amber-400',
  },
  {
    key: 'inFlight',
    label: 'In flight',
    hint: 'Leased to a worker',
    icon: LoaderCircle,
    tone: 'bg-violet-50 text-violet-600',
    bar: 'bg-violet-500',
  },
  {
    key: 'dlq',
    label: 'Dead-lettered',
    hint: 'Gave up; needs a person',
    icon: OctagonX,
    tone: 'bg-red-50 text-red-600',
    bar: 'bg-red-500',
  },
  {
    key: 'succeeded',
    label: 'Succeeded',
    hint: 'Acked with a result',
    icon: CircleCheck,
    tone: 'bg-emerald-50 text-emerald-600',
    bar: 'bg-emerald-500',
  },
];

const totalOf = (stats: QueueStats) => STATES.reduce((sum, { key }) => sum + stats[key], 0);

export function StatTiles({ stats }: { stats: QueueStats | undefined }) {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
      {STATES.map(({ key, label, hint, icon: Icon, tone }) => (
        <Card key={key} size="sm">
          <CardContent className="flex items-start justify-between gap-3">
            <div className="flex flex-col gap-1">
              <span className="text-xs font-medium text-muted-foreground">{label}</span>
              {stats === undefined ? (
                <Skeleton className="h-8 w-12" />
              ) : (
                <span className="text-2xl font-semibold tabular-nums">{stats[key].toLocaleString()}</span>
              )}
              <span className="text-xs text-muted-foreground">{hint}</span>
            </div>
            <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg', tone)}>
              <Icon className="size-4" />
            </span>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

export function StatsBar({ stats }: { stats: QueueStats }) {
  const total = totalOf(stats);
  if (total === 0) return <span className="text-xs text-muted-foreground">No tasks</span>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div className="flex h-2 w-full min-w-32 overflow-hidden rounded-full bg-muted" aria-label={`${total} tasks`}>
          {STATES.map(({ key, bar }) =>
            stats[key] === 0 ? null : (
              <div key={key} className={bar} style={{ width: `${(stats[key] / total) * 100}%` }} />
            ),
          )}
        </div>
      </TooltipTrigger>
      <TooltipContent className="flex-col items-start">
        {STATES.map(({ key, label, bar }) => (
          <span key={key} className="flex items-center gap-2">
            <span className={cn('size-2 rounded-full', bar)} />
            {label}: {stats[key].toLocaleString()}
          </span>
        ))}
      </TooltipContent>
    </Tooltip>
  );
}
