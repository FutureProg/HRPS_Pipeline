// One-off, run-once copy of the existing hrps_data rows from the old MySQL
// database (OLD_DATABASE_URL) into the new safe_streets_halton.hrps_data
// table in Postgres (DATABASE_URL). Not part of the deployed pipeline — see
// CONTEXT.md's definition of "Backfill" for why this lives outside src/.
//
// Safe to re-run: upsertRows conflicts on globalId, so a partial or repeated
// run just re-writes the same rows rather than duplicating them.
//
// Usage: npx varlock run --inject vars -- deno run -A db-migration/migrate_mysql_to_postgres.ts
import mysql2 from "mysql2/promise";
import { createDb, upsertRows } from "../src/db/client.ts";
import type { HrpsRow } from "../src/map_feature.ts";

const BATCH_SIZE = 2000;

interface MysqlHrpsRow {
  caseNo: string | null;
  date: Date;
  description: string;
  location: string | null;
  city: string | null;
  latitude: number;
  longitude: number;
  globalId: string;
}

function toHrpsRow(row: MysqlHrpsRow): HrpsRow {
  return {
    caseNo: row.caseNo,
    date: row.date,
    description: row.description,
    location: row.location,
    city: row.city,
    latitude: row.latitude,
    longitude: row.longitude,
    globalId: row.globalId,
  };
}

function requiredEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}

async function main() {
  const source = await mysql2.createConnection(
    requiredEnv("OLD_DATABASE_URL"),
  );
  const target = createDb(requiredEnv("DATABASE_URL"));
  // One Run start for the whole import, so every row shares the same stamp.
  const runStart = new Date();

  try {
    const [countRows] = await source.query(
      "select count(*) as total from hrps_data",
    );
    const total = (countRows as { total: number }[])[0].total;
    console.log(`Migrating ${total} rows from MySQL to Postgres...`);

    let migrated = 0;
    let lastGlobalId = "";

    while (true) {
      const [queryRows] = await source.query(
        `select
           case_no as caseNo,
           date,
           description,
           location,
           city,
           latitude,
           longitude,
           globalID as globalId
         from hrps_data
         where globalID > ?
         order by globalID
         limit ?`,
        [lastGlobalId, BATCH_SIZE],
      );
      const rows = queryRows as MysqlHrpsRow[];

      if (rows.length === 0) break;

      await upsertRows(target, rows.map(toHrpsRow), runStart);
      migrated += rows.length;
      lastGlobalId = rows[rows.length - 1].globalId;
      console.log(`  ${migrated}/${total} rows migrated`);
    }

    console.log(`Done. Migrated ${migrated} rows.`);
  } finally {
    await source.end();
    // postgres-js keeps its connection pool open otherwise, which leaves
    // the process hanging indefinitely after the migration finishes.
    await target.$client.end();
  }
}

await main();
