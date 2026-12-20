import { defineConfig } from 'vite-plus';

const generated = [
  'apps/api/drizzle/**',
  'apps/web/src/routeTree.gen.ts',
  'docs/**',
  '**/dist/**',
  'coverage/**',
  'pnpm-lock.yaml',
];

const NO_CROSS_PACKAGE_PATHS = {
  regex: '(^|/)(apps|packages)/',
  message: 'Import another workspace package by name (@tq/…), never by path.',
};

const ONE_OBJECT_MODULES = [
  {
    group: ['**/db/*-repository'],
    allowImportNamePattern: '^(task|queue)Repository$',
    allowTypeImports: true,
    message: 'A repository module exports one object: import { taskRepository } and call taskRepository.insert(...).',
  },
  {
    group: ['**/db/clock'],
    allowImportNames: ['clock'],
    message: 'Import { clock } and call clock.now / clock.plusMs(...), so every call says where it lives.',
  },
  {
    group: ['@/lib/format'],
    allowImportNames: ['format'],
    message: 'Import { format } and call format.timeAgo(...), so every call says where it lives.',
  },
];

const SERVER_ONLY = [
  'fastify',
  'fastify-*',
  '@fastify/*',
  'drizzle-orm',
  'drizzle-orm/*',
  'pg',
  '@tq/api',
  '@tq/api/*',
];

const NO_VITEST = { name: 'vitest', message: 'Import test APIs from vite-plus/test.' };

const NO_MEMO = {
  name: 'react',
  importNames: ['useMemo', 'useCallback', 'memo'],
  message: 'React Compiler memoises; write plain code.',
};

const NO_EFFECTS = {
  name: 'react',
  importNames: ['useEffect', 'useLayoutEffect'],
  message: 'Server state lives in TanStack Query (useQuery, useMutation); derive the rest during render.',
};

const NO_SERVER_FNS = {
  name: '@tanstack/react-start',
  importNames: ['createServerFn', 'useServerFn', 'createServerOnlyFn', 'createMiddleware'],
  message: 'SPA mode: data comes from the Fastify API through TanStack Query, not Start server functions.',
};

type LintOverride = { files: string[]; rules: Record<string, ['error', unknown]> };

const restrict = (
  files: string[],
  banned: string[],
  message: string,
  paths: { name: string; importNames?: string[]; message: string }[] = [],
) =>
  ({
    files,
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [NO_VITEST, ...paths],
          patterns: [
            NO_CROSS_PACKAGE_PATHS,
            ...ONE_OBJECT_MODULES,
            ...(banned.length ? [{ group: banned, message, allowTypeImports: false }] : []),
          ],
        },
      ],
    },
  }) satisfies LintOverride;

export default defineConfig({
  lint: {
    ignorePatterns: generated,
    plugins: ['typescript', 'react', 'import', 'unicorn', 'oxc', 'jsx-a11y'],
    jsPlugins: ['eslint-plugin-no-comments'],
    categories: { correctness: 'error' },
    options: { typeAware: true, typeCheck: true },
    rules: {
      'no-comments/disallowComments': 'error',
      'no-console': 'error',
      'import/no-cycle': ['error', { ignoreTypes: false }],
      'typescript/consistent-type-assertions': ['error', { assertionStyle: 'never' }],
      'typescript/no-non-null-assertion': 'error',
      'typescript/no-explicit-any': 'error',
      'typescript/no-deprecated': 'error',
      'typescript/promise-function-async': 'error',
      'typescript/no-floating-promises': 'error',
      'react/rules-of-hooks': 'error',
      'react/exhaustive-deps': 'error',
      'react/jsx-no-comment-textnodes': 'error',
      ...Object.fromEntries(
        [
          'no-deriving-state-in-effects',
          'set-state-in-effect',
          'set-state-in-render',
          'purity',
          'refs',
          'immutability',
          'static-components',
        ].map((rule) => [`react/${rule}`, 'error']),
      ),
      'no-restricted-imports': [
        'error',
        { paths: [NO_VITEST], patterns: [NO_CROSS_PACKAGE_PATHS, ...ONE_OBJECT_MODULES] },
      ],
    },
    overrides: [
      restrict(
        ['packages/shared/**'],
        [...SERVER_ONLY, '@tq/*', 'react', 'react-dom', '@tanstack/*', 'node:*'],
        'The contract depends on zod only: it runs in the API, the worker and the browser.',
      ),
      restrict(
        ['packages/harness/**'],
        [...SERVER_ONLY, '@tq/worker', '@tq/worker/*', 'react', 'react-dom'],
        'The harness talks to the queue over HTTP only.',
      ),
      restrict(
        ['apps/worker/**'],
        [...SERVER_ONLY, 'react', 'react-dom'],
        'Workers talk to the queue through @tq/harness only.',
      ),
      restrict(
        ['apps/web/**'],
        [...SERVER_ONLY, '@tq/harness', '@tq/harness/*', '@tq/worker', '@tq/worker/*', 'node:*'],
        'The browser sees the HTTP contract (@tq/shared) only.',
        [NO_MEMO, NO_EFFECTS, NO_SERVER_FNS],
      ),
      { files: ['apps/web/src/router.tsx'], rules: { 'import/no-cycle': 'off' } },
      { files: ['apps/*/src/**', 'packages/*/src/**'], rules: { 'import/no-default-export': 'error' } },
      restrict(
        ['test/**'],
        ['@electric-sql/pglite', '@electric-sql/pglite/*', 'pg-mem'],
        'Queue tests run on real Postgres (Testcontainers): an in-process database cannot reproduce lock contention.',
      ),
      {
        files: ['apps/api/src/db/**', 'apps/api/src/queue/**'],
        rules: {
          'no-restricted-globals': [
            'error',
            { name: 'Date', message: 'Queue time comes from Postgres now(); JS clocks differ between machines.' },
          ],
        },
      },
      restrict(
        ['apps/api/src/http/**'],
        ['drizzle-orm', 'drizzle-orm/*', 'pg', '**/db/*'],
        'http/ is transport only: validate the request, call the queue service, map the outcome to a status.',
      ),
      restrict(
        ['apps/api/src/queue/**'],
        ['fastify', 'fastify-*', '@fastify/*', 'drizzle-orm', 'drizzle-orm/*', 'pg', '**/http/*'],
        'queue/ holds the use cases: no HTTP and no SQL; statements live in db/*-repository.ts.',
      ),
      restrict(
        ['apps/api/src/db/**'],
        ['fastify', 'fastify-*', '@fastify/*', '@tq/*', '**/http/*', '**/queue/*'],
        'db/ is the bottom layer: rows in, rows out.',
      ),
    ],
  },
  fmt: {
    singleQuote: true,
    printWidth: 120,
    ignorePatterns: [...generated, '**/*.md'],
  },
  staged: {
    '*': 'vp check --fix',
  },
  run: {
    tasks: {
      verify: {
        command: ['vp check', 'vp run -r typecheck', 'vpx knip', 'vp test run'],
        cache: false,
      },
    },
  },
  test: {
    clearMocks: true,
    restoreMocks: true,
    projects: [
      {
        test: {
          name: 'unit',
          include: ['apps/*/src/**/*.test.ts', 'packages/*/src/**/*.test.ts'],
        },
      },
      {
        test: {
          name: 'integration',
          include: ['test/**/*.test.ts'],
          globalSetup: ['./test/fixtures/postgres-container.ts'],
          testTimeout: 30_000,
          hookTimeout: 120_000,
        },
      },
    ],
  },
});
