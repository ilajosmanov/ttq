# Task Queue

Postgres-backed task queue, worker harness and UI. Design: [DESIGN.md](./DESIGN.md). Demo: [DEMO.md](./DEMO.md).

```mermaid
flowchart LR
  browser[Browser] -->|":5173, /api proxied"| web["Web UI: Vite SPA"]
  web --> api["API: Fastify :4000"]
  producer[Producers] --> api
  worker["Worker: harness + js, http, llm handlers"] -->|"claim, ack, nack, extend"| api
  api --> pg[("Postgres :5433")]
  worker -->|llm| anthropic[Anthropic API]
  worker -->|http| targets[HTTP targets]
```

## Setup

Node ≥ 22.22, Docker or Podman, and the [Vite+](https://viteplus.dev) CLI (`vp`) or pnpm.

```sh
vp install
```

Without Vite+, pnpm runs the same project, because `vite-plus` is a dev dependency:

```sh
pnpm install
pnpm dev                  # same as vp run dev
pnpm test                 # same as vp test run
pnpm exec vp run verify   # any other vp command: prefix it with pnpm exec
```

## Run

```sh
vp run --log labeled dev   # Postgres :5433 → migrations → API :4000 + worker + UI :5173, one process, lines prefixed by app
vp run dev                 # same, unprefixed output
vp run db:down             # stop Postgres
```

API docs: http://localhost:4000/docs (OpenAPI generated from the route schemas; spec at `/docs/json`).

`llm` tasks call Anthropic through the Vercel AI SDK and need `ANTHROPIC_API_KEY`: copy
`apps/worker/.env.example` to `apps/worker/.env` (git-ignored) and fill it in, or export it. Models named `fake-*` (`fake-echo`, `fake-rate-limited`, `fake-overloaded`, `fake-bad-request`)
need no key.

## Check and test

```sh
vp check --fix    # format, lint, types
vp test run       # unit + integration tests; integration starts its own Postgres
vp run verify     # the pre-push gate: check, typecheck, knip, tests
vp test run test/concurrent-claim.test.ts   # the required concurrency test
```

## Database

```sh
vp run db:generate --name <change>   # after editing apps/api/src/db/schema.ts
vp run db:migrate
vp run db:studio                     # browse the database at https://local.drizzle.studio
```

## Build and deploy

```sh
vp run @tq/web#build      # static SPA in apps/web/dist/client; rewrite unknown paths to /_shell.html
vp run @tq/api#start      # API; env: DATABASE_URL, HOST, PORT, LOG_LEVEL, REAPER_INTERVAL_MS
vp run @tq/worker#start   # worker; env: API_URL, QUEUE, WORKER_ID, CONCURRENCY, LOG_LEVEL, ANTHROPIC_API_KEY
```

## What is implemented

- **API** (Fastify + Drizzle + Postgres): enqueue with `delay` and `dedupeKey`; `claim` with
  `FOR UPDATE SKIP LOCKED`; `ack`/`nack`/`release`/`extend` fenced by worker and attempt (`409 LEASE_LOST`);
  a lease reaper; per-queue retry policy (exponential backoff with full jitter, max attempts); DLQ
  listing and requeue; stats.
- **Harness** (`packages/harness`): concurrency limit, heartbeats, abort on lease loss, retryable vs
  permanent errors, graceful shutdown.
- **Handlers** (`apps/worker`): `js` in a `worker_thread` + `vm` context with heap and time limits;
  `http` via `fetch` with timeout, body cap and `Idempotency-Key`; `llm` via the Vercel AI SDK, plus
  `fake-*` models for keyless runs.
- **UI** (TanStack Start SPA, TanStack Query, shadcn/ui): an overview of every queue with live
  counts; per queue, its stats and every task, filtered by status (all, ready,
  in flight, succeeded, DLQ), with its result or error; any task can be inspected, DLQ tasks requeued.
- **Tests** on real Postgres: claim concurrency, leases, retry/DLQ, dedupe, harness, handlers, API.

## What is not

- The `js` sandbox is not a security boundary (`vm` escapes exist); `isolated-vm` or a container is next.
- No SSRF guard on `http`, no `Retry-After`, no retention of finished tasks.
- Workers poll; no `LISTEN/NOTIFY`. One worker serves one queue.
- Queue policy is changed in SQL, not through the API. No UI tests.
- The brief's non-goals (priority, fairness, fan-out, multi-tenancy, auth beyond `X-Worker-Id`) are not built, as asked.
- No per-attempt history; a task keeps only its last error.

## Why not exactly-once

A handler's side effect (an HTTP call, LLM spend) happens outside our database. If a worker crashes
after the effect but before its `ack` commits, nothing on our side can tell whether it happened, so
the queue must either run it again or drop it. We run it again: delivery is at-least-once. Consumers
get what they need to make that safe: a task ID that is stable across attempts (sent as
`Idempotency-Key` by the `http` handler), producer-side `dedupeKey`, and fenced acks so a stale
worker can't overwrite a newer result. Details: [DESIGN.md §7](./DESIGN.md#7-idempotency-end-to-end).
