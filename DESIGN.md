# DESIGN — Task Queue

## 0. Assumptions

- **At-least-once delivery**; exactly-once is a non-goal (§7).
- **The server owns retry policy.** The harness reports `nack { reason, retryable }`;
  the server chooses "ready after backoff" or "DLQ". A retry is a re-delivery.
- **`X-Worker-Id`** identifies a worker; a body `workerId` must match it.
  `ack`/`nack`/`release`/`extend` carry `attempt` as a fencing token, and `ack` carries the
  result, so completion and result are stored in one statement.
- `delay` is in ms; ordering is best-effort FIFO. Queues are created on first use
  with default policy. A worker serves one queue. Extra endpoints: `GET /queues`,
  `GET /tasks/:id`, `GET /queues/:name/tasks` (keyset by `created_at`), `POST /tasks/:id/release` (§6).

## 1. Storage and layout

**Postgres**, because the hard problem is "exactly one claimer per task,
durably", and `SKIP LOCKED` solves it in one statement. State, result and DLQ
share a row, so there is no second store to reconcile. Redis needs Lua for the
same atomicity; SQLite serialises all writers. Every timestamp is the database's
`now()`, so worker clock skew can't corrupt a lease.

```mermaid
stateDiagram-v2
  direction LR
  [*] --> ready: enqueue
  ready --> in_flight: claim
  in_flight --> succeeded: ack
  in_flight --> ready: retry
  in_flight --> dlq: give up
  dlq --> ready: requeue
```

`claim` adds 1 to `attempts`, so a task that keeps crashing its worker still
reaches the DLQ. _Retry_ is a retryable nack or an expired lease with attempts
left, after backoff; _give up_ is a permanent nack or the last attempt. A `delay`
keeps a `ready` task unclaimable until `run_at`; requeue resets `attempts` to 0.

```mermaid
flowchart LR
  producer["Producers and web UI"] -->|REST| http
  worker["Workers: harness + handlers"] -->|"claim, ack, nack, extend"| http
  subgraph api [API process]
    http["http/ routes, validation, status codes"] --> queue["queue/ use cases, reaper"]
    queue --> db["db/ one SQL statement per state change"]
  end
  db --> pg[("Postgres: queues, tasks, dedupe_keys")]
```

Lint enforces the layers. Each state change is one conditional `UPDATE`, so the
state machine's rules are the `WHERE` clauses, in `db/task-repository.ts`;
`queue/queue-service.ts` decides what zero rows means (404, 409, or a repeated
ack).

## 2. `claim` under concurrency — `claimReady`

```sql
WITH picked AS (
  SELECT id FROM tasks
  WHERE queue = $queue AND status = 'ready' AND run_at <= now()
  ORDER BY run_at, id LIMIT $max
  FOR UPDATE SKIP LOCKED
)
UPDATE tasks
SET status = 'in_flight', lease_owner = $worker, attempts = attempts + 1,
    lease_until = now() + $lease_ms * interval '1 ms'
WHERE id IN (SELECT id FROM picked)
RETURNING *;
```

```mermaid
---
config:
  sequence:
    mirrorActors: false
---
sequenceDiagram
  participant W1 as Worker 1
  participant PG as Postgres
  participant W2 as Worker 2
  W1->>PG: claim, max 2
  Note over PG: W1's transaction locks T1, T2
  W2->>PG: claim, max 2, at the same moment
  Note over PG: T1, T2 are locked, so they are skipped, not waited on
  PG-->>W2: T3, T4
  PG-->>W1: T1, T2
```

If the first claimer already committed, Postgres re-checks the `WHERE` on the
new row version (EvalPlanQual), sees `in_flight`, and drops it. So a row goes
only to the transaction that locked it while `ready`. Rejected:
SERIALIZABLE (aborts under contention), a per-queue advisory lock (serialises
claimers).

**Test.** `concurrent-claim.test.ts`: 4 harness workers, 50 mixed tasks, every
handler run timed; every task ran and no two runs of a task overlap. Removing the
row lock fails it. Real Postgres: PGlite has one connection and can't contend.

## 3. Lease model — `heldBy`, `failureTransition`, `queue/reaper.ts`

- **Duration** `lease_ms` per queue, default 30 s. **Renewal**: `extend` every
  `leaseMs / 3`, tolerating two missed beats.
- **Fencing**: `ack`/`nack`/`release`/`extend` update only `WHERE status = 'in_flight'
  AND lease_owner = $worker AND attempts = $attempt`. Zero rows is **409
  `LEASE_LOST`**; the harness aborts the handler and drops its outcome. Without
  `attempts`, a worker that lost and re-claimed a task could complete the new
  lease with the old run's result.
- **Recovery**: every second the API runs one `UPDATE … WHERE status = 'in_flight'
  AND lease_until < now()`, applying the same `failureTransition` as a retryable
  `nack` (`ready` after backoff, or `dlq` on the last attempt) with
  `last_error = 'lease expired (held by W)'`. It is idempotent and row-locked, so
  N API replicas can run it; a racing late `ack` either wins the lock or finds the
  row no longer `in_flight`. Recovery takes at most `lease_ms` + 1 s.

## 4. A worker dies holding a task

```mermaid
---
config:
  sequence:
    mirrorActors: false
---
sequenceDiagram
  participant W1 as Worker 1
  participant Q as API + Postgres
  participant W2 as Worker 2
  W1->>Q: t=0 claim T: attempt 1, lease to 30
  W1->>Q: t=10, 20 extend: lease to 50
  Note over W1: t=25 SIGKILL
  Note over Q: t≤51 reaper: lease expired, T back to ready
  W2->>Q: claim T: attempt 2
  W2->>Q: ack: succeeded, result stored
```

With attempts exhausted, T goes to `dlq` instead. If W1 was only paused, its
late `extend`/`ack` with `attempt: 1` gets 409 and its result is dropped; side
effects it already caused are why consumers must be idempotent (§7).

## 5. Retry policy

**Exponential backoff, full jitter**, in SQL:
`random() × min(backoff_max_ms, backoff_base_ms × 2^(attempts−1))`, defaults
1 s base, 5 min cap, 10 attempts, per queue: ~8.5 min rides out a short outage.
Doubling eases off a struggling dependency; jitter stops a 503 burst returning
as a synchronised retry storm.

Retryable means "could a rerun plausibly give a different answer?"

| Type   | Retryable                                | Permanent → DLQ at once                 |
| ------ | ---------------------------------------- | --------------------------------------- |
| `http` | network, timeout, 408, 429, 5xx          | other 4xx                               |
| `llm`  | 429, overloaded, 5xx, network, timeout   | 400, auth, refusal, missing API key     |
| `js`   | none: no I/O, so deterministic           | any throw, timeout, heap limit          |
| any    | unclassified errors                      | no handler for the type                 |

Unclassified errors retry: a wasted retry is cheap and bounded, a lost task is
not. A worker crash during `js` still retries via the lease, because it is the
worker's fault, not the script's.

## 6. Dispatch and isolation — `packages/harness`, `apps/worker`

`register(type, handler)` fills a map keyed by type; a claimed task runs the
handler for its `task.type`, and one with no handler is a permanent nack. Each task
runs in its own promise; a throw is classified by `RetryableError` /
`PermanentError`; ack and nack retry on network errors or 5xx. `stop()` drains for
10 s, then aborts and **releases** the rest: `ready` at once, run not counted
(`max_attempts + 1`: `attempts` is the fencing token, so release never lowers it). A handler
ignoring the abort is left to its lease.

```mermaid
flowchart LR
  claim["claim, up to free slots"] --> run["run; extend every leaseMs / 3"]
  run -->|returns| ack["ack(result)"]
  run -->|throws| nack["nack(retryable?)"]
  run -->|"extend gets 409"| abort["abort, drop outcome"]
```

- **`js`**: a `worker_thread` per task; `vm` context without `require`/`process`/
  `fetch`, `args` parsed inside it so no host object gets in; 64 MB heap; wall-clock
  kill. Not a security boundary.
- **`http`**: `fetch` bounded by a timeout and the lease signal; stored body
  capped at 1 MB.
- **`llm`**: AI SDK `generateText` (Anthropic) with SDK retries off, so the queue
  sees every failure and the lease isn't stretched. `fake-*` models need no key.

## 7. Idempotency, end to end

**Why not exactly-once.** The side effect happens outside our database. After a
crash between "handler finished" and "ack committed" we cannot know if it
happened, so we redeliver or drop. Only the downstream can close that window. So:
at-least-once, plus the tools to be idempotent.

**Producer — `taskRepository.insert`.** One transaction claims the dedupe key (`ON CONFLICT
DO UPDATE … WHERE expires_at <= now()`), then inserts the task. A held key answers
**200** `deduplicated: true` with the existing task; concurrent duplicates
serialise on the key's primary key.

**Queue and consumer.** `ack` stores result and state in one `UPDATE`; a repeated
ack of the same lease returns the stored task, any other late ack/nack gets 409.
`task.id` is stable across attempts and `http` sends it as `Idempotency-Key`; a
downstream that ignores it may see a request twice.

## 8. Next day / cut

**Next, with another day:** `LISTEN/NOTIFY` instead of polling; per-attempt
history; `isolated-vm` for `js`; an SSRF guard; `Retry-After`; retention; metrics.

**Cut, and why:** a queue-config API (policy is one SQL row); SSE (one polled
query serves the only screen); UI tests (a thin client over a tested API).
