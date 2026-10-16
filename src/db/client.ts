import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { getColumns, max, sql, type EmptyRelations } from "drizzle-orm";
import postgres from "postgres";
import { hrpsData } from "./schema.ts";
import type { HrpsRow } from "../map_feature.ts";

export function createDb(
  databaseUrl: string,
  options: { ssl?: postgres.Options<Record<string, never>>["ssl"] } = {
    ssl: "require",
  },
): PostgresJsDatabase<EmptyRelations> & { $client: postgres.Sql<{}>; } {
  const client = postgres(databaseUrl, { ssl: options.ssl });
  return drizzle({ client });
}

export type Db = ReturnType<typeof createDb>;

// Every column except the globalId we upsert on gets refreshed from the
// incoming row; deriving this from the table itself means adding or renaming
// an hrps_data column doesn't require touching this file too. The audit
// timestamps are managed here instead: insertedAt is preserved from the
// original insert and updatedAt is bumped to now() on every conflict.
const {
  globalId: _globalId,
  insertedAt: _insertedAt,
  updatedAt: _updatedAt,
  ...updatableColumns
} = getColumns(hrpsData);
const UPDATE_SET = {
  ...Object.fromEntries(
    Object.entries(updatableColumns).map((
      [key, column],
    ) => [key, sql.raw(`excluded."${column.name}"`)]),
  ),
  updatedAt: sql`now()`,
};

export async function upsertRows(db: Db, rows: HrpsRow[]): Promise<void> {
  if (rows.length === 0) return;

  await db
    .insert(hrpsData)
    .values(rows)
    .onConflictDoUpdate({ target: hrpsData.globalId, set: UPDATE_SET });
}

export async function getLatestDate(db: Db): Promise<Date | null> {
  const result = await db
    .select({ maxDate: max(hrpsData.date) })
    .from(hrpsData);

  return result[0]?.maxDate ?? null;
}
