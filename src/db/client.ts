import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { and, getColumns, lte, max, sql, type EmptyRelations } from "drizzle-orm";
import postgres from "postgres";
import { hrpsData } from "./schema.ts";
import type { HrpsRow } from "../map_feature.ts";

export function createDb(
  databaseUrl: string,
  options: {
    ssl?: postgres.Options<Record<string, never>>["ssl"];
    // Hyperdrive guidance for Workers: a small pool and no type fetch round trip.
    max?: number;
    fetchTypes?: boolean;
  } = {
    ssl: "require",
  },
): PostgresJsDatabase<EmptyRelations> & { $client: postgres.Sql<{}>; } {
  const client = postgres(databaseUrl, {
    ssl: options.ssl,
    ...(options.max === undefined ? {} : { max: options.max }),
    ...(options.fetchTypes === undefined
      ? {}
      : { fetch_types: options.fetchTypes }),
  });
  return drizzle({ client });
}

export type Db = ReturnType<typeof createDb>;

// Columns that carry HRPS data. globalId is the upsert key and the two
// timestamps are pipeline bookkeeping; everything else is derived from the
// table so adding or renaming an hrps_data column doesn't require touching
// this file too.
const {
  globalId: _globalId,
  insertedAt: _insertedAt,
  updatedAt: _updatedAt,
  ...dataColumns
} = getColumns(hrpsData);

const DATA_COLUMN_UPDATES = Object.fromEntries(
  Object.entries(dataColumns).map((
    [key, column],
  ) => [key, sql.raw(`excluded."${column.name}"`)]),
);

// IS DISTINCT FROM so NULL -> value (and value -> NULL) counts as a change.
const ANY_DATA_COLUMN_CHANGED = sql.join(
  Object.values(dataColumns).map((column) =>
    sql`${column} is distinct from ${sql.raw(`excluded."${column.name}"`)}`
  ),
  sql` or `,
);

/**
 * Upserts rows by globalId. `runStart` stamps inserted_at/updated_at; an
 * existing row is only rewritten (and its updated_at bumped) when a data
 * column actually differs, so unchanged re-fetches leave it untouched. A run
 * that started before the row's last write is ignored for that row.
 */
export async function upsertRows(
  db: Db,
  rows: HrpsRow[],
  runStart: Date,
): Promise<void> {
  if (rows.length === 0) return;

  await db
    .insert(hrpsData)
    .values(
      rows.map((row) => ({
        ...row,
        insertedAt: runStart,
        updatedAt: runStart,
      })),
    )
    .onConflictDoUpdate({
      target: hrpsData.globalId,
      set: { ...DATA_COLUMN_UPDATES, updatedAt: runStart },
      // Overlapping runs (cron + HTTP) can finish out of order; an older run
      // must never overwrite what a later-starting run already wrote.
      setWhere: and(lte(hrpsData.updatedAt, runStart), ANY_DATA_COLUMN_CHANGED),
    });
}

export async function getLatestDate(db: Db): Promise<Date | null> {
  const result = await db
    .select({ maxDate: max(hrpsData.date) })
    .from(hrpsData);

  return result[0]?.maxDate ?? null;
}
