import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import postgres from "postgres";
import { createDb, type Db } from "../db/client.ts";

const MIGRATIONS_DIR = join(import.meta.dirname, "..", "..", "db-migration", "migrations");

export interface TestDatabase {
  db: Db;
  /** Connection string of the throwaway database. */
  url: string;
  stop(): Promise<void>;
}

/**
 * A throwaway Postgres with the real migrations applied. CI points `TEST_DATABASE_URL` at a
 * service container; without it a container is started with Docker, so the same tests run
 * locally and in CI. The schema is dropped and rebuilt, so anything but a local database is
 * refused.
 */
export async function startTestDatabase(): Promise<TestDatabase> {
  const externalUrl = process.env.TEST_DATABASE_URL;
  if (externalUrl && !["localhost", "127.0.0.1"].includes(new URL(externalUrl).hostname)) {
    throw new Error("TEST_DATABASE_URL must point at a local throwaway database (localhost)");
  }

  let container: StartedPostgreSqlContainer | undefined;
  let url = externalUrl;
  if (url === undefined) {
    // The database is named like the real one, which the health check also expects.
    container = await new PostgreSqlContainer("postgres:16")
      .withDatabase("safe_streets_halton")
      .start();
    url = container.getConnectionUri();
  }

  const setup = postgres(url, { onnotice: () => {} });
  await setup.unsafe("DROP SCHEMA IF EXISTS safe_streets_halton CASCADE");
  // The real drizzle migrations, in order, so the table cannot drift from production.
  for (const name of readdirSync(MIGRATIONS_DIR).sort()) {
    const file = readFileSync(join(MIGRATIONS_DIR, name, "migration.sql"), "utf8");
    for (const statement of file.split("--> statement-breakpoint")) {
      await setup.unsafe(statement);
    }
  }
  await setup.end();

  const db = createDb(url, { ssl: false });
  return {
    db,
    url,
    async stop() {
      await db.$client.end();
      await container?.stop();
    },
  };
}
