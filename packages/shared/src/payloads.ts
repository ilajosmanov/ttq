import { z } from 'zod';

export const TASK_TYPES = ['llm', 'js', 'http'] as const;
export const TaskType = z.enum(TASK_TYPES);
export type TaskType = z.infer<typeof TaskType>;

const MAX_TIMEOUT_MS = 120_000;
const timeoutMs = z.int().positive().max(MAX_TIMEOUT_MS).optional();

export const LlmMessage = z.object({
  role: z.enum(['system', 'user', 'assistant']),
  content: z.string().min(1),
});

export const LlmPayload = z
  .object({
    model: z.string().min(1).max(200),
    prompt: z.string().min(1).optional(),
    messages: z.array(LlmMessage).min(1).optional(),
    maxTokens: z.int().positive().max(64_000).optional(),
    timeoutMs,
  })
  .refine((p) => (p.prompt === undefined) !== (p.messages === undefined), {
    error: 'Provide exactly one of `prompt` or `messages`',
  });
export type LlmPayload = z.infer<typeof LlmPayload>;

export const JsPayload = z.object({
  code: z.string().min(1).max(100_000),
  args: z.unknown().optional(),
  timeoutMs,
});
export type JsPayload = z.infer<typeof JsPayload>;

export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'] as const;

export const HttpPayload = z.object({
  method: z.enum(HTTP_METHODS),
  url: z.url({ protocol: /^https?$/ }),
  headers: z.record(z.string(), z.string()).optional(),
  body: z.unknown().optional(),
  timeoutMs,
});
export type HttpPayload = z.infer<typeof HttpPayload>;
