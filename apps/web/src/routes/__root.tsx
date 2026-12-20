import { type QueryClient, useQuery } from '@tanstack/react-query';
import { HeadContent, Link, Outlet, Scripts, createRootRouteWithContext } from '@tanstack/react-router';
import { cn } from 'cn';
import { Layers } from 'lucide-react';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { queueQueries } from '@/queries';
import appCss from '../styles.css?url';

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: 'Task Queue' },
    ],
    links: [{ rel: 'stylesheet', href: appCss }],
  }),
  component: RootDocument,
});

function RootDocument() {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body className="min-h-screen bg-muted/40 text-foreground antialiased">
        <TooltipProvider delayDuration={150}>
          <header className="sticky top-0 z-10 border-b bg-background/80 backdrop-blur">
            <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-6">
              <Link to="/" className="flex items-center gap-2 font-semibold tracking-tight">
                <span className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
                  <Layers className="size-4" />
                </span>
                Task Queue
              </Link>
              <ApiStatus />
            </div>
          </header>
          <main className="mx-auto flex max-w-6xl flex-col gap-6 px-6 py-8">
            <Outlet />
          </main>
          <Toaster position="bottom-right" />
        </TooltipProvider>
        <Scripts />
      </body>
    </html>
  );
}

function ApiStatus() {
  const { isError, isSuccess } = useQuery(queueQueries.list());
  const label = isError ? 'API unreachable' : isSuccess ? 'Live' : 'Connecting';
  return (
    <span className="flex items-center gap-2 text-xs text-muted-foreground">
      <span className="relative flex size-2">
        {isSuccess && (
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-75" />
        )}
        <span
          className={cn(
            'relative inline-flex size-2 rounded-full',
            isError ? 'bg-red-500' : isSuccess ? 'bg-emerald-500' : 'bg-muted-foreground',
          )}
        />
      </span>
      {label}
    </span>
  );
}
