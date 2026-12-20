import {
  type AckBody,
  ApiErrorBody,
  ClaimResponse,
  type ErrorCode,
  ExtendResponse,
  type NackBody,
  type ReleaseBody,
  TaskResponse,
  WORKER_ID_HEADER,
} from '@tq/shared/api';
import ky, { type BeforeErrorState, isHTTPError, isNetworkError, isTimeoutError } from 'ky';

export class ApiRequestError extends Error {
  override readonly name = 'ApiRequestError';

  constructor(
    readonly status: number,
    readonly code: ErrorCode | 'NETWORK',
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

export interface QueueClientOptions {
  baseUrl: string;
  workerId: string;
  fetch?: typeof fetch;
}

const REPORT_RETRY = { limit: 2, methods: ['post'], statusCodes: [408, 429, 500, 502, 503, 504], jitter: true };

const enc = encodeURIComponent;

function toApiRequestError({ error }: BeforeErrorState) {
  if (isHTTPError(error)) {
    const body = ApiErrorBody.safeParse(error.data);
    return body.success
      ? new ApiRequestError(error.response.status, body.data.error.code, body.data.error.message, { cause: error })
      : new ApiRequestError(error.response.status, 'INTERNAL', error.message, { cause: error });
  }
  if (isNetworkError(error) || isTimeoutError(error))
    return new ApiRequestError(0, 'NETWORK', error.message, { cause: error });
  return error;
}

export function createQueueClient(options: QueueClientOptions) {
  const http = ky.create({
    prefix: options.baseUrl,
    fetch: options.fetch,
    retry: 0,
    headers: { [WORKER_ID_HEADER]: options.workerId },
    hooks: { beforeError: [toApiRequestError] },
  });
  return {
    async claim(queue: string, max: number) {
      return http.post(`queues/${enc(queue)}/claim`, { json: { max } }).json(ClaimResponse);
    },

    async ack(taskId: string, body: AckBody) {
      return http.post(`tasks/${enc(taskId)}/ack`, { json: body, retry: REPORT_RETRY }).json(TaskResponse);
    },

    async nack(taskId: string, body: NackBody) {
      return http.post(`tasks/${enc(taskId)}/nack`, { json: body, retry: REPORT_RETRY }).json(TaskResponse);
    },

    async release(taskId: string, body: ReleaseBody) {
      return http.post(`tasks/${enc(taskId)}/release`, { json: body, retry: REPORT_RETRY }).json(TaskResponse);
    },

    async extend(taskId: string, attempt: number) {
      return http.post(`tasks/${enc(taskId)}/extend`, { json: { attempt } }).json(ExtendResponse);
    },
  };
}

export type QueueClient = ReturnType<typeof createQueueClient>;
