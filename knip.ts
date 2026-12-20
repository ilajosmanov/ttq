import type { KnipConfig } from 'knip';

const config: KnipConfig = {
  $schema: 'https://unpkg.com/knip@6/schema.json',
  workspaces: {
    '.': {
      entry: ['test/**/*.test.ts'],
      project: ['test/**/*.ts'],
    },
    'apps/*': {
      project: ['src/**/*.{ts,tsx,css}'],
    },
    'packages/*': {
      project: ['src/**/*.ts'],
    },
  },
  compilers: {
    css: (text: string) => [...text.matchAll(/(?<=@)import[^;]+/g)].join('\n'),
  },
};

export default config;
