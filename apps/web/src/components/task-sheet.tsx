import type { Task } from '@tq/shared/api';
import type { ReactNode } from 'react';
import { Separator } from '@/components/ui/separator';
import { SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { TaskStatusBadge } from '@/components/task-status-badge';
import { TaskTypeBadge } from '@/components/task-type-badge';
import { format } from '@/lib/format';

export function TaskSheet({ task, now }: { task: Task; now: number }) {
  return (
    <SheetContent className="w-full gap-0 sm:max-w-xl">
      <SheetHeader>
        <SheetTitle className="flex items-center gap-2">
          Task <span className="font-mono">{format.shortId(task.id)}</span>
          <TaskTypeBadge type={task.type} />
        </SheetTitle>
        <SheetDescription>Queue {task.queue}</SheetDescription>
      </SheetHeader>
      <Separator />
      <div className="flex flex-col gap-6 overflow-y-auto p-4">
        <dl className="grid grid-cols-[8rem_1fr] gap-x-4 gap-y-2 text-sm">
          <Field label="ID">
            <span className="font-mono text-xs break-all">{task.id}</span>
          </Field>
          <Field label="Status">
            <TaskStatusBadge task={task} now={now} />
          </Field>
          <Field label="Attempts">
            {task.attempts} of {task.maxAttempts}
          </Field>
          <Field label="Created">{format.dateTime(task.createdAt)}</Field>
          {task.status === 'ready' && <Field label="Runs at">{format.dateTime(task.runAt)}</Field>}
          {task.leaseOwner !== null && task.status === 'in_flight' && (
            <Field label="Leased to">
              <span className="font-mono text-xs">{task.leaseOwner}</span>
            </Field>
          )}
          {task.completedAt !== null && <Field label="Completed">{format.dateTime(task.completedAt)}</Field>}
          {task.dlqAt !== null && <Field label="Dead-lettered">{format.dateTime(task.dlqAt)}</Field>}
          {task.dedupeKey !== null && (
            <Field label="Dedupe key">
              <span className="font-mono text-xs">{task.dedupeKey}</span>
            </Field>
          )}
        </dl>
        {task.lastError !== null && (
          <Section title="Last error">
            <pre className="rounded-lg border border-red-200 bg-red-50 p-3 font-mono text-xs whitespace-pre-wrap text-red-700">
              {task.lastError}
            </pre>
          </Section>
        )}
        {task.result !== null && (
          <Section title="Result">
            <pre className="overflow-x-auto rounded-lg border border-emerald-200 bg-emerald-50 p-3 font-mono text-xs whitespace-pre-wrap text-emerald-900">
              {JSON.stringify(task.result, null, 2)}
            </pre>
          </Section>
        )}
        <Section title="Payload">
          <pre className="overflow-x-auto rounded-lg bg-muted p-3 font-mono text-xs">
            {JSON.stringify(task.payload, null, 2)}
          </pre>
        </Section>
      </div>
    </SheetContent>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">{title}</h3>
      {children}
    </section>
  );
}
