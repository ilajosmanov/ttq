import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, createFileRoute } from '@tanstack/react-router';
import { type QueueStats, type Task, TaskStatus } from '@tq/shared/api';
import { Inbox, PanelRightOpen, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { LoadError } from '@/components/load-error';
import { StatTiles } from '@/components/queue-stats';
import { TaskSheet } from '@/components/task-sheet';
import { TaskStatusBadge } from '@/components/task-status-badge';
import { TaskTypeBadge } from '@/components/task-type-badge';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Sheet, SheetTrigger } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { format } from '@/lib/format';
import { queueQueries, requeueTask } from '@/queries';

export const Route = createFileRoute('/queues/$name')({
  validateSearch: (search: Record<string, unknown>) => {
    const status = TaskStatus.safeParse(search.status);
    return status.success ? { status: status.data } : {};
  },
  component: QueueDetail,
});

function QueueDetail() {
  const { name } = Route.useParams();
  const { data: stats, error } = useQuery(queueQueries.stats(name));
  return (
    <>
      <div className="flex flex-col gap-3">
        <Breadcrumb>
          <BreadcrumbList>
            <BreadcrumbItem>
              <BreadcrumbLink asChild>
                <Link to="/">Queues</Link>
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              <BreadcrumbPage>{name}</BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
        <h1 className="text-2xl font-semibold tracking-tight">{name}</h1>
      </div>
      {error ? (
        <LoadError what={`queue ${name}`} error={error} />
      ) : (
        <>
          <StatTiles stats={stats} />
          <Tasks name={name} stats={stats} />
        </>
      )}
    </>
  );
}

const FILTERS = [
  { value: 'all', label: 'All', count: (s: QueueStats) => s.ready + s.delayed + s.inFlight + s.succeeded + s.dlq },
  { value: 'ready', label: 'Ready', count: (s: QueueStats) => s.ready + s.delayed },
  { value: 'in_flight', label: 'In flight', count: (s: QueueStats) => s.inFlight },
  { value: 'succeeded', label: 'Succeeded', count: (s: QueueStats) => s.succeeded },
  { value: 'dlq', label: 'Dead-lettered', count: (s: QueueStats) => s.dlq },
] as const;

const DESCRIPTIONS: Record<TaskStatus | 'all', string> = {
  all: 'Every task in this queue, newest first. Inspect one to see its payload, result or error.',
  ready: 'Waiting for a worker, including delayed tasks and retries backing off.',
  in_flight: 'Leased to a worker right now.',
  succeeded: 'Acked with a result. Inspect one to see what it returned.',
  dlq: 'Tasks the queue gave up on. Fix the cause, then requeue: attempts start again from zero.',
};

function Tasks({ name, stats }: { name: string; stats: QueueStats | undefined }) {
  const { status } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { data, error, isPending, fetchNextPage, hasNextPage, isFetchingNextPage, dataUpdatedAt } = useInfiniteQuery(
    status === 'dlq' ? queueQueries.dlq(name) : queueQueries.tasks(name, status),
  );
  const tasks = data?.pages.flatMap((page) => page.items) ?? [];
  const selectFilter = (value: string) => {
    const next = TaskStatus.safeParse(value);
    void navigate({ search: next.success ? { status: next.data } : {}, replace: true });
  };

  return (
    <Card>
      <CardHeader className="gap-3">
        <CardTitle>Tasks</CardTitle>
        <Tabs value={status ?? 'all'} onValueChange={selectFilter}>
          <TabsList>
            {FILTERS.map(({ value, label, count }) => (
              <TabsTrigger key={value} value={value} className="gap-1.5">
                {label}
                {stats !== undefined && (
                  <span
                    className={
                      value === 'dlq' && stats.dlq > 0
                        ? 'rounded-full bg-red-100 px-1.5 text-xs text-red-700 tabular-nums'
                        : 'text-xs text-muted-foreground tabular-nums'
                    }
                  >
                    {count(stats)}
                  </span>
                )}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <CardDescription>{DESCRIPTIONS[status ?? 'all']}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {isPending ? (
          <div className="flex flex-col gap-3">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : error ? (
          <LoadError what="tasks" error={error} />
        ) : tasks.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-10 text-center">
            <Inbox className="size-8 text-muted-foreground" />
            <p className="font-medium">No tasks here</p>
            <p className="text-sm text-muted-foreground">Tasks show up as soon as they are enqueued.</p>
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Task</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Attempts</TableHead>
                <TableHead>Outcome</TableHead>
                <TableHead>Created</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {tasks.map((task) => (
                <TaskRow key={task.id} task={task} now={dataUpdatedAt} />
              ))}
            </TableBody>
          </Table>
        )}
        {hasNextPage && (
          <Button
            variant="outline"
            className="self-center"
            onClick={() => void fetchNextPage()}
            disabled={isFetchingNextPage}
          >
            {isFetchingNextPage ? 'Loading…' : 'Load more'}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

function outcomeOf(task: Task, now: number) {
  if (task.status === 'succeeded') return { text: summarise(task.result), tone: 'text-emerald-700' };
  if (task.lastError !== null) return { text: task.lastError, tone: 'text-red-700' };
  if (task.status === 'ready' && Date.parse(task.runAt) > now) {
    return { text: `runs ${format.timeAgo(task.runAt, now)}`, tone: 'text-amber-700' };
  }
  return { text: '—', tone: 'text-muted-foreground' };
}

function summarise(result: unknown) {
  if (typeof result === 'object' && result !== null) {
    if ('text' in result && typeof result.text === 'string') return result.text;
    if ('status' in result && typeof result.status === 'number') return `HTTP ${result.status}`;
  }
  return JSON.stringify(result) ?? 'no result';
}

function TaskRow({ task, now }: { task: Task; now: number }) {
  const queryClient = useQueryClient();
  const requeue = useMutation({
    mutationFn: async () => requeueTask(task.id),
    onSuccess: () =>
      toast.success(`Task ${format.shortId(task.id)} requeued`, {
        description: 'It is ready again with a fresh set of attempts.',
      }),
    onError: (error) => toast.error(`Could not requeue ${format.shortId(task.id)}`, { description: error.message }),
    onSettled: async () => queryClient.invalidateQueries({ queryKey: queueQueries.all() }),
  });
  const outcome = outcomeOf(task, now);

  return (
    <TableRow>
      <TableCell>
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="font-mono text-xs">{format.shortId(task.id)}</span>
          </TooltipTrigger>
          <TooltipContent className="font-mono">{task.id}</TooltipContent>
        </Tooltip>
      </TableCell>
      <TableCell>
        <TaskTypeBadge type={task.type} />
      </TableCell>
      <TableCell>
        <TaskStatusBadge task={task} now={now} />
      </TableCell>
      <TableCell className="text-right tabular-nums">
        {task.attempts}/{task.maxAttempts}
      </TableCell>
      <TableCell className="max-w-sm">
        <p className={`line-clamp-2 font-mono text-xs break-words whitespace-normal ${outcome.tone}`}>{outcome.text}</p>
      </TableCell>
      <TableCell className="text-xs whitespace-nowrap text-muted-foreground">
        <Tooltip>
          <TooltipTrigger asChild>
            <span>{format.timeAgo(task.createdAt, now)}</span>
          </TooltipTrigger>
          <TooltipContent>{format.dateTime(task.createdAt)}</TooltipContent>
        </Tooltip>
      </TableCell>
      <TableCell>
        <div className="flex justify-end gap-2">
          <Sheet>
            <SheetTrigger asChild>
              <Button size="sm" variant="ghost" aria-label={`Inspect task ${task.id}`}>
                <PanelRightOpen data-icon="inline-start" />
                Inspect
              </Button>
            </SheetTrigger>
            <TaskSheet task={task} now={now} />
          </Sheet>
          {task.status === 'dlq' && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => requeue.mutate()}
              disabled={requeue.isPending}
              aria-label={`Requeue task ${task.id}`}
            >
              <RotateCcw data-icon="inline-start" />
              {requeue.isPending ? 'Requeueing…' : 'Requeue'}
            </Button>
          )}
        </div>
      </TableCell>
    </TableRow>
  );
}
