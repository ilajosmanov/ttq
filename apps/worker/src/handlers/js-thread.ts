import vm from 'node:vm';
import { parentPort, workerData } from 'node:worker_threads';

const { code, argsJson }: { code: string; argsJson?: string } = workerData;

const describeError = (err: unknown) => {
  if (typeof err !== 'object' || err === null) return { name: 'Error', message: String(err) };
  const { name, message }: { name?: unknown; message?: unknown } = err;
  return {
    name: typeof name === 'string' ? name : 'Error',
    message: typeof message === 'string' ? message : 'thrown value has no message',
  };
};

const run = async () => {
  const context = vm.createContext(Object.create(null));
  const parseInContext: (text: string) => unknown = vm.runInContext('JSON.parse', context);
  const script: (args: unknown) => Promise<unknown> = vm.runInContext(
    `(async function (args) {\n${code}\n})`,
    context,
    { filename: 'task.js' },
  );
  const value = await script(argsJson === undefined ? undefined : parseInContext(argsJson));
  return JSON.stringify(value === undefined ? null : value);
};

run().then(
  (json) => parentPort?.postMessage({ ok: true, json }),
  (err: unknown) => parentPort?.postMessage({ ok: false, ...describeError(err) }),
);
