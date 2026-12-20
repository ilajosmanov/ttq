import { useQuery } from '@tanstack/react-query';
import { Link, createFileRoute, useNavigate } from '@tanstack/react-router';
import type { QueueStats } from '@tq/shared/api';
import { ChevronRight, Inbox } from 'lucide-react';
import { LoadError } from '@/components/load-error';
import { StatsBar, StatTiles } from '@/components/queue-stats';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { queueQueries } from '@/queries';

export const Route = createFileRoute('/')({ component: Overview });

const EMPTY: QueueStats = { ready: 0, delayed: 0, inFlight: 0, dlq: 0, succeeded: 0 };

function Overview() {
  const { data, error, isPending } = useQuery(queueQueries.list());
  const navigate = useNavigate();
  const totals = data?.queues.reduce(
    (sum, { stats }) => ({
      ready: sum.ready + stats.ready,
      delayed: sum.delayed + stats.delayed,
      inFlight: sum.inFlight + stats.inFlight,
      dlq: sum.dlq + stats.dlq,
      succeeded: sum.succeeded + stats.succeeded,
    }),
    EMPTY,
  );

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Overview</h1>
        <p className="text-sm text-muted-foreground">Every queue, refreshed every second.</p>
      </div>
      {error ? <LoadError what="queues" error={error} /> : <StatTiles stats={totals} />}
      <Card>
        <CardHeader>
          <CardTitle>Queues</CardTitle>
          <CardDescription>
            Click a queue to see its tasks, results and dead letters. A queue appears on its first enqueue or claim.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isPending ? (
            <div className="flex flex-col gap-3">
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
            </div>
          ) : error ? null : data.queues.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-10 text-center">
              <Inbox className="size-8 text-muted-foreground" />
              <p className="font-medium">No queues yet</p>
              <p className="text-sm text-muted-foreground">Enqueue a task to create one.</p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Queue</TableHead>
                  <TableHead className="w-1/3">Tasks by state</TableHead>
                  <TableHead className="text-right">Ready</TableHead>
                  <TableHead className="text-right">Delayed</TableHead>
                  <TableHead className="text-right">In flight</TableHead>
                  <TableHead className="text-right">DLQ</TableHead>
                  <TableHead className="text-right">Succeeded</TableHead>
                  <TableHead className="w-8" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.queues.map(({ name, stats }) => (
                  <TableRow
                    key={name}
                    className="group cursor-pointer"
                    onClick={() => void navigate({ to: '/queues/$name', params: { name } })}
                  >
                    <TableCell>
                      <Link
                        to="/queues/$name"
                        params={{ name }}
                        className="font-medium underline-offset-4 group-hover:underline"
                      >
                        {name}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <StatsBar stats={stats} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{stats.ready}</TableCell>
                    <TableCell className="text-right tabular-nums">{stats.delayed}</TableCell>
                    <TableCell className="text-right tabular-nums">{stats.inFlight}</TableCell>
                    <TableCell className="text-right">
                      {stats.dlq > 0 ? (
                        <Badge variant="destructive">{stats.dlq}</Badge>
                      ) : (
                        <span className="text-muted-foreground tabular-nums">0</span>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{stats.succeeded}</TableCell>
                    <TableCell>
                      <ChevronRight
                        aria-hidden
                        className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </>
  );
}
