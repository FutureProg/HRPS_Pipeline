import { getColumns } from "drizzle-orm";
import type postgres from "postgres";
import { hrpsData } from "./db/schema.ts";

export interface CheckResult {
  name: "connect" | "database" | "table" | "insert";
  ok: boolean;
  /** A short reason, never a connection string. */
  detail?: string;
}

export interface HealthReport {
  ok: boolean;
  checks: CheckResult[];
}

/** Thrown inside the insert check's transaction to roll it back, so no row is ever kept. */
class Rollback extends Error {}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Checks that the database behind the connection is the one we expect, has the table the code
 * declares, and accepts an insert. The insert runs in a transaction that is always rolled back.
 * Later checks are skipped when an earlier one fails, because their answers would mean nothing.
 */
export async function runHealthChecks(
  client: postgres.Sql,
  expectedDatabase: string,
): Promise<HealthReport> {
  const checks: CheckResult[] = [];
  const record = (result: CheckResult) => {
    checks.push(result);
    return result.ok;
  };
  const skipped = (name: CheckResult["name"]) =>
    record({ name, ok: false, detail: "skipped because an earlier check failed" });

  const connected = await run("connect", async () => {
    await client`select 1`;
  });
  if (!connected) {
    skipped("database");
    skipped("table");
    skipped("insert");
    return { ok: false, checks };
  }

  const rightDatabase = await run("database", async () => {
    const [{ name }] = await client`select current_database() as name`;
    if (name !== expectedDatabase) {
      throw new Error(`connected to "${name}" but expected "${expectedDatabase}"`);
    }
  });
  if (!rightDatabase) {
    skipped("table");
    skipped("insert");
    return { ok: false, checks };
  }

  const hasTable = await run("table", async () => {
    const rows = await client`
      select column_name from information_schema.columns
      where table_schema = 'safe_streets_halton' and table_name = 'hrps_data'`;
    const actual = new Set(rows.map((row) => row.column_name as string));
    const declared = Object.values(getColumns(hrpsData)).map((column) => column.name);
    const missing = declared.filter((name) => !actual.has(name));
    if (actual.size === 0) throw new Error("table safe_streets_halton.hrps_data not found");
    if (missing.length > 0) throw new Error(`table is missing columns: ${missing.join(", ")}`);
  });
  if (!hasTable) {
    skipped("insert");
    return { ok: false, checks };
  }

  await run("insert", async () => {
    try {
      await client.begin(async (tx) => {
        await tx`
          insert into safe_streets_halton.hrps_data
            (date, description, latitude, longitude, "globalId", inserted_at, updated_at)
          values (now(), 'health check', 0, 0, ${`health-check-${crypto.randomUUID()}`}, now(), now())`;
        throw new Rollback();
      });
    } catch (error) {
      // The rollback is the expected ending; anything else means the insert was refused.
      if (!(error instanceof Rollback)) throw error;
    }
  });

  return { ok: checks.every((check) => check.ok), checks };

  async function run(name: CheckResult["name"], check: () => Promise<void>): Promise<boolean> {
    try {
      await check();
      return record({ name, ok: true });
    } catch (error) {
      return record({ name, ok: false, detail: message(error) });
    }
  }
}
