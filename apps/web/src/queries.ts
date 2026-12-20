import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import { QueueListResponse, QueueStats, TaskPage, TaskResponse, type TaskStatus } from '@tq/shared/api';
import { api } from './api';

const LIVE = { refetchInterval: 1_000, retry: false } as const;
const PAGE_SIZE = 20;

const queuePath = (name: string) => `queues/${encodeURIComponent(name)}`;

export const queueQueries = {
  all: () => ['queues'] as const,
  list: () =>
    queryOptions({
      queryKey: queueQueries.all(),
      queryFn: async ({ signal }) => api.get('queues', { signal }).json(QueueListResponse),
      ...LIVE,
    }),
  stats: (name: string) =>
    queryOptions({
      queryKey: [...queueQueries.all(), name, 'stats'],
      queryFn: async ({ signal }) => api.get(`${queuePath(name)}/stats`, { signal }).json(QueueStats),
      ...LIVE,
    }),
  dlq: (name: string) =>
    infiniteQueryOptions({
      queryKey: [...queueQueries.all(), name, 'dlq'],
      queryFn: async ({ pageParam, signal }) =>
        api
          .get(`${queuePath(name)}/dlq`, {
            searchParams: { limit: PAGE_SIZE, cursor: pageParam || undefined },
            signal,
          })
          .json(TaskPage),
      initialPageParam: '',
      getNextPageParam: (last) => last.nextCursor ?? undefined,
      ...LIVE,
    }),
  tasks: (name: string, status: TaskStatus | undefined) =>
    infiniteQueryOptions({
      queryKey: [...queueQueries.all(), name, 'tasks', status ?? 'all'],
      queryFn: async ({ pageParam, signal }) =>
        api
          .get(`${queuePath(name)}/tasks`, {
            searchParams: { limit: PAGE_SIZE, status, cursor: pageParam || undefined },
            signal,
          })
          .json(TaskPage),
      initialPageParam: '',
      getNextPageParam: (last) => last.nextCursor ?? undefined,
      ...LIVE,
    }),
};

export const requeueTask = async (taskId: string) =>
  api.post(`tasks/${encodeURIComponent(taskId)}/requeue`).json(TaskResponse);
