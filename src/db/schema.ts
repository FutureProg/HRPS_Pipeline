import {
  double,
  mysqlTable,
  text,
  timestamp,
  varchar,
} from "drizzle-orm/mysql-core";

// The unique constraint on globalId (hrps_data_unique_globalId) already exists in the
// database and is what onDuplicateKeyUpdate relies on; it's not redeclared here since
// this project doesn't run drizzle-kit migrations against this table.
export const hrpsData = mysqlTable("hrps_data", {
  caseNo: text("case_no"),
  date: timestamp().onUpdateNow().notNull(),
  description: text().notNull(),
  location: text(),
  city: text(),
  latitude: double().notNull(),
  longitude: double().notNull(),
  globalId: varchar({ length: 255 }).notNull(),
});
