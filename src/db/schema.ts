import {
  doublePrecision,
  pgSchema,
  text,
  timestamp,
  varchar,
} from "drizzle-orm/pg-core";

export const safeStreetsHalton = pgSchema("safe_streets_halton");

export const hrpsData = safeStreetsHalton.table("hrps_data", {
  caseNo: text("case_no"),
  date: timestamp({ withTimezone: true }).notNull(),
  description: text().notNull(),
  location: text(),
  city: text(),
  latitude: doublePrecision().notNull(),
  longitude: doublePrecision().notNull(),
  globalId: varchar({ length: 255 }).notNull().unique(),
  // Pipeline bookkeeping (not HRPS data): the Run start that first stored /
  // last changed the row. See CONTEXT.md.
  insertedAt: timestamp("inserted_at", { withTimezone: true }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
});
