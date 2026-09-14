import { drizzle } from "drizzle-orm/mysql2";
import { getTableColumns, max, sql } from "drizzle-orm";
import mysql2 from "mysql2";
import { hrpsData } from "./schema.ts";
import type { HrpsRow } from "../map_feature.ts";

export function createDb(databaseUrl: string) {
  const pool = mysql2.createPool({ uri: databaseUrl, timezone: "Z" });
  return drizzle({ client: pool });
}

export type Db = ReturnType<typeof createDb>;

// Every column except the globalId we upsert on gets refreshed from the
// incoming row; deriving this from the table itself means adding or renaming
// an hrps_data column doesn't require touching this file too.
const { globalId: _globalId, ...updatableColumns } = getTableColumns(
  hrpsData,
);
const UPDATE_SET = Object.fromEntries(
  Object.entries(updatableColumns).map((
    [key, column],
  ) => [key, sql`values(${column})`]),
);

export async function upsertRows(db: Db, rows: HrpsRow[]): Promise<void> {
  if (rows.length === 0) return;

  await db
    .insert(hrpsData)
    .values(rows)
    .onDuplicateKeyUpdate({ set: UPDATE_SET });
}

export async function getLatestDate(db: Db): Promise<Date | null> {
  const result = await db
    .select({ maxDate: max(hrpsData.date) })
    .from(hrpsData);

  return result[0]?.maxDate ?? null;
}
