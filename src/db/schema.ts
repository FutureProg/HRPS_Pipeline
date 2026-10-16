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
  insertedAt: timestamp("inserted_at", { withTimezone: true }).notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull()
    .defaultNow(),
});
