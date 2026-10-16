import { assertEquals } from "@std/assert";
import { afterAll, beforeAll, describe, it } from "@std/testing/bdd";
import {
  type StartedPostgreSqlContainer,
  PostgreSqlContainer,
} from "@testcontainers/postgresql";
import { eq } from "drizzle-orm";
import postgres from "postgres";
import { createDb, type Db, getLatestDate, upsertRows } from "./client.ts";
import { hrpsData } from "./schema.ts";
import type { HrpsRow } from "../map_feature.ts";

// Matches the real safe_streets_halton.hrps_data DDL produced by the
// drizzle-kit migration in ./migrations.
const CREATE_SCHEMA_SQL = `
  CREATE SCHEMA IF NOT EXISTS safe_streets_halton;
  CREATE TABLE safe_streets_halton.hrps_data (
    case_no text,
    date timestamp with time zone NOT NULL,
    description text NOT NULL,
    location text,
    city text,
    latitude double precision NOT NULL,
    longitude double precision NOT NULL,
    "globalId" varchar(255) NOT NULL UNIQUE,
    inserted_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now()
  )
`;

function makeRow(overrides: Partial<HrpsRow> & { globalId: string }): HrpsRow {
  return {
    caseNo: "202500000000",
    date: new Date("2026-01-01T00:00:00Z"),
    description: "MVC - PI",
    location: "MAIN ST",
    city: "BURLINGTON",
    latitude: 43.1,
    longitude: -79.1,
    ...overrides,
  };
}

describe("db/client (integration)", {
  sanitizeResources: false,
  sanitizeOps: false,
}, () => {
  let container: StartedPostgreSqlContainer;
  let db: Db;

  beforeAll(async () => {
    container = await new PostgreSqlContainer("postgres:16").start();
    const setupClient = postgres(container.getConnectionUri());
    await setupClient.unsafe(CREATE_SCHEMA_SQL);
    await setupClient.end();
    db = createDb(container.getConnectionUri(), { ssl: false });
  });

  afterAll(async () => {
    await container.stop();
  });

  it("returns null from getLatestDate when the table is empty", async () => {
    assertEquals(await getLatestDate(db), null);
  });

  it("upserts a new row that can be read back by globalId", async () => {
    const row = makeRow({
      globalId: "11111111-1111-1111-1111-111111111111",
      description: "MVC - HIT & RUN",
    });

    await upsertRows(db, [row]);

    const [stored] = await db.select().from(hrpsData).where(
      eq(hrpsData.globalId, row.globalId),
    );
    assertEquals(stored.description, "MVC - HIT & RUN");
    assertEquals(stored.caseNo, row.caseNo);
    assertEquals(stored.city, row.city);
  });

  it("updates the existing row instead of duplicating it when globalId matches", async () => {
    const globalId = "22222222-2222-2222-2222-222222222222";
    await upsertRows(db, [makeRow({ globalId, description: "MVC - PI" })]);

    await upsertRows(db, [
      makeRow({ globalId, description: "MVC - FATALITY" }),
    ]);

    const rows = await db.select().from(hrpsData).where(
      eq(hrpsData.globalId, globalId),
    );
    assertEquals(rows.length, 1);
    assertEquals(rows[0].description, "MVC - FATALITY");
  });

  it("populates insertedAt/updatedAt on insert and only bumps updatedAt on conflict", async () => {
    const globalId = "55555555-5555-5555-5555-555555555555";
    await upsertRows(db, [makeRow({ globalId })]);
    const [first] = await db.select().from(hrpsData).where(
      eq(hrpsData.globalId, globalId),
    );
    assertEquals(first.insertedAt instanceof Date, true);
    assertEquals(first.updatedAt instanceof Date, true);

    await new Promise((resolve) => setTimeout(resolve, 20));
    await upsertRows(db, [makeRow({ globalId, description: "MVC - FATALITY" })]);
    const [second] = await db.select().from(hrpsData).where(
      eq(hrpsData.globalId, globalId),
    );
    assertEquals(second.insertedAt, first.insertedAt);
    assertEquals(second.updatedAt > first.updatedAt, true);
  });

  it("returns the max stored date from getLatestDate", async () => {
    const laterDate = new Date("2030-06-01T00:00:00Z");
    await upsertRows(db, [
      makeRow({
        globalId: "33333333-3333-3333-3333-333333333333",
        date: new Date("2030-01-01T00:00:00Z"),
      }),
      makeRow({
        globalId: "44444444-4444-4444-4444-444444444444",
        date: laterDate,
      }),
    ]);

    assertEquals(await getLatestDate(db), laterDate);
  });
});
