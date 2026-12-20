import { ApiRequestError } from '@tq/harness/client';
import {
  ApiErrorBody,
  type EnqueueBody,
  EnqueueResponse,
  QueueStats,
  TaskPage,
  TaskResponse,
  type TaskStatus,
} from '@tq/shared/api';
import ky, { type BeforeErrorState, isHTTPError } from 'ky';

const toApiRequestError = ({ error }: BeforeErrorState) => {
  if (!isHTTPError(error)) return error;
  const body = ApiErrorBody.parse(error.data);
  return new ApiRequestError(error.response.status, body.error.code, body.error.message, { cause: error });
};

const enc = encodeURIComponent;

export function createProducer(baseUrl: string) {
  const http = ky.create({ prefix: baseUrl, retry: 0, hooks: { beforeError: [toApiRequestError] } });
  return {
    async enqueue(queue: string, body: EnqueueBody) {
      return http.post(`queues/${enc(queue)}/tasks`, { json: body }).json(EnqueueResponse);
    },
    async stats(queue: string) {
      return http.get(`queues/${enc(queue)}/stats`).json(QueueStats);
    },
    async dlq(queue: string, page: { limit?: number; cursor?: string } = {}) {
      return http.get(`queues/${enc(queue)}/dlq`, { searchParams: page }).json(TaskPage);
    },
    async tasks(queue: string, query: { status?: TaskStatus; limit?: number; cursor?: string } = {}) {
      return http.get(`queues/${enc(queue)}/tasks`, { searchParams: query }).json(TaskPage);
    },
    async requeue(taskId: string) {
      return http.post(`tasks/${enc(taskId)}/requeue`).json(TaskResponse);
    },
    async getTask(taskId: string) {
      return http.get(`tasks/${enc(taskId)}`).json(TaskResponse);
    },
  };
}

export type Producer = ReturnType<typeof createProducer>;
