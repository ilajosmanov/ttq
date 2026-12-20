import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { runMigrations } from '@tq/api/db/migrate';
import pg from 'pg';
import type { TestProject } from 'vite-plus/test/node';
import { TEMPLATE_DB, withDatabase } from './test-database';

let container: StartedPostgreSqlContainer | undefined;

export default async function setup(project: TestProject) {
  if (process.env.DOCKER_HOST?.includes('podman')) process.env.TESTCONTAINERS_RYUK_PRIVILEGED ??= 'true';
  container = await new PostgreSqlContainer('postgres:17-alpine').start();
  const adminUrl = container.getConnectionUri();

  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${TEMPLATE_DB}`);
  await admin.end();

  await runMigrations(withDatabase(adminUrl, TEMPLATE_DB));
  project.provide('pgAdminUrl', adminUrl);

  return async () => {
    await container?.stop();
  };
}

declare module 'vite-plus/test' {
  export interface ProvidedContext {
    pgAdminUrl: string;
  }
}
