import { drizzle } from "drizzle-orm/mysql2";
import { max, sql } from "drizzle-orm";
import mysql2 from "mysql2/promise";
import { hrpsData } from "./schema.ts";
import type { HrpsRow } from "../map_feature.ts";

export function createDb(databaseUrl: string) {
  const pool = mysql2.createPool({ uri: databaseUrl, timezone: "Z" });
  return drizzle({ client: pool });
}

export type Db = ReturnType<typeof createDb>;

export async function upsertRows(db: Db, rows: HrpsRow[]): Promise<void> {
  if (rows.length === 0) return;

  await db
    .insert(hrpsData)
    .values(rows)
    .onDuplicateKeyUpdate({
      set: {
        caseNo: sql`values(${hrpsData.caseNo})`,
        date: sql`values(${hrpsData.date})`,
        description: sql`values(${hrpsData.description})`,
        location: sql`values(${hrpsData.location})`,
        city: sql`values(${hrpsData.city})`,
        latitude: sql`values(${hrpsData.latitude})`,
        longitude: sql`values(${hrpsData.longitude})`,
      },
    });
}

export async function getLatestDate(db: Db): Promise<Date | null> {
  const result = await db
    .select({ maxDate: max(hrpsData.date) })
    .from(hrpsData);

  return result[0]?.maxDate ?? null;
}
