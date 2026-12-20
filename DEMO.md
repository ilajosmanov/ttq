# Demo

Start everything with `vp run --log labeled dev`, then open the UI at http://localhost:5173 and the queue at
http://localhost:5173/queues/default. Every command below is one line; paste it into a second terminal. Each reply
contains the task `id`; `curl -s localhost:4000/tasks/<id>` shows it, or click **Inspect** in the UI. The same calls
can be sent from http://localhost:4000/docs ("Try it out").

## Each task type, for real

JavaScript, run in a sandboxed thread on the worker:

```sh
curl -s localhost:4000/queues/default/tasks -H 'content-type: application/json' -d '{"type":"js","payload":{"code":"const fib = n => n < 2 ? n : fib(n - 1) + fib(n - 2); return { n: args.n, fib: fib(args.n) }","args":{"n":25}}}'
```

An HTTP request, made by the worker:

```sh
curl -s localhost:4000/queues/default/tasks -H 'content-type: application/json' -d '{"type":"http","payload":{"method":"GET","url":"https://api.github.com/repos/nodejs/node","headers":{"user-agent":"task-queue-demo"}}}'
```

A Claude call (needs `ANTHROPIC_API_KEY` in `apps/worker/.env`; `"model":"fake-echo"` needs no key):

```sh
curl -s localhost:4000/queues/default/tasks -H 'content-type: application/json' -d '{"type":"llm","payload":{"model":"claude-opus-5-5","prompt":"Explain a dead-letter queue in two sentences.","maxTokens":300}}'
```

Show: **Succeeded** tab, the outcome column, then **Inspect** for the full result and token usage.

## Failures

Retryable: httpbin answers 503, so the task retries with growing, jittered gaps until it reaches the DLQ. The
default policy retries for minutes (10 attempts); for the demo, shorten it to 5 attempts, about 20 s, before
enqueueing (a task keeps the attempt limit it was enqueued with):

```sh
docker compose exec db psql -U tq -d tq -c "UPDATE queues SET max_attempts = 5 WHERE name = 'default'"
```

Then:

```sh
curl -s localhost:4000/queues/default/tasks -H 'content-type: application/json' -d '{"type":"http","payload":{"method":"GET","url":"https://httpbin.org/status/503"}}'
```

Permanent: a `SyntaxError` cannot improve on a rerun, so it goes to the DLQ on attempt 1:

```sh
curl -s localhost:4000/queues/default/tasks -H 'content-type: application/json' -d '{"type":"js","payload":{"code":"return {"}}'
```

Show: the **Dead-lettered** tab, the error, then **Requeue**: attempts reset and it runs again.

## Queue features

Delay: the task waits in **Delayed** and the row says when it runs:

```sh
curl -s localhost:4000/queues/default/tasks -H 'content-type: application/json' -d '{"type":"js","payload":{"code":"return 1"},"delay":30000}'
```

Dedupe: run it twice; the first answers 201, the second 200 with the same id and `"deduplicated":true`:

```sh
curl -s -w '\n%{http_code}\n' localhost:4000/queues/default/tasks -H 'content-type: application/json' -d '{"type":"js","payload":{"code":"return 1"},"dedupeKey":"order-42"}'
```

## A worker dies mid-task

Enqueue a task that runs for 20 s:

```sh
curl -s localhost:4000/queues/default/tasks -H 'content-type: application/json' -d '{"type":"js","payload":{"code":"const end = Date.now() + 20000; while (Date.now() < end) {}","timeoutMs":60000}}'
```

While it is **In flight**, kill the worker: its pid is the number at the end of `workerId` in the
`worker started` log line.

- `kill -9 <pid>`: the task stays in flight until its 30 s lease expires, then goes back to ready with
  `lease expired (held by …)`.
- `kill -INT <pid>` instead: a graceful stop gives the task 10 s to finish, then releases it: ready at once with
  `worker shutting down`, without waiting for the lease, and the attempt does not count (**Inspect** shows
  `1 of 11`).

Either way, `touch apps/worker/src/main.ts` restarts the worker, which runs the task as attempt 2.

## Tests

```sh
vp run verify                                # lint, types, knip and every test
vp test run test/concurrent-claim.test.ts    # the required concurrency test
```
