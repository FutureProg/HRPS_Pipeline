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
    inserted_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL
  )
`;

const RUN_1 = new Date("2026-02-01T18:00:00Z");
const RUN_2 = new Date("2026-02-02T18:00:00Z");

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
  // CI points TEST_DATABASE_URL at a Postgres service container. Without it the tests start
  // their own container with Docker, so the same files run locally and in CI.
  let container: StartedPostgreSqlContainer | undefined;
  let db: Db;

  beforeAll(async () => {
    const externalUrl = process.env.TEST_DATABASE_URL;
    // The schema is dropped below, so refuse anything that is not a local throwaway database.
    if (externalUrl && !["localhost", "127.0.0.1"].includes(new URL(externalUrl).hostname)) {
      throw new Error("TEST_DATABASE_URL must point at a local throwaway database (localhost)");
    }
    let connectionUri = externalUrl;
    if (connectionUri === undefined) {
      container = await new PostgreSqlContainer("postgres:16").start();
      connectionUri = container.getConnectionUri();
    }
    const setupClient = postgres(connectionUri);
    // The schema is rebuilt every run so a shared database never carries rows over.
    await setupClient.unsafe("DROP SCHEMA IF EXISTS safe_streets_halton CASCADE");
    await setupClient.unsafe(CREATE_SCHEMA_SQL);
    await setupClient.end();
    db = createDb(connectionUri, { ssl: false });
  });

  afterAll(async () => {
    await db.$client.end();
    await container?.stop();
  });

  it("returns null from getLatestDate when the table is empty", async () => {
    assertEquals(await getLatestDate(db), null);
  });

  it("upserts a new row that can be read back by globalId", async () => {
    const row = makeRow({
      globalId: "11111111-1111-1111-1111-111111111111",
      description: "MVC - HIT & RUN",
    });

    await upsertRows(db, [row], RUN_1);

    const [stored] = await db.select().from(hrpsData).where(
      eq(hrpsData.globalId, row.globalId),
    );
    assertEquals(stored.description, "MVC - HIT & RUN");
    assertEquals(stored.caseNo, row.caseNo);
    assertEquals(stored.city, row.city);
  });

  it("updates the existing row instead of duplicating it when globalId matches", async () => {
    const globalId = "22222222-2222-2222-2222-222222222222";
    await upsertRows(db, [makeRow({ globalId, description: "MVC - PI" })], RUN_1);

    await upsertRows(db, [
      makeRow({ globalId, description: "MVC - FATALITY" }),
    ], RUN_2);

    const rows = await db.select().from(hrpsData).where(
      eq(hrpsData.globalId, globalId),
    );
    assertEquals(rows.length, 1);
    assertEquals(rows[0].description, "MVC - FATALITY");
  });

  describe("insert and update timestamps", () => {
    const readTimestamps = async (globalId: string) => {
      const [r] = await db.select({
        insertedAt: hrpsData.insertedAt,
        updatedAt: hrpsData.updatedAt,
      }).from(hrpsData).where(eq(hrpsData.globalId, globalId));
      return r;
    };

    it("stamps a new row with the run start for both inserted_at and updated_at", async () => {
      const globalId = "55555555-5555-5555-5555-555555555555";
      await upsertRows(db, [makeRow({ globalId })], RUN_1);

      assertEquals(await readTimestamps(globalId), {
        insertedAt: RUN_1,
        updatedAt: RUN_1,
      });
    });

    it("leaves both timestamps untouched when a later run re-upserts identical data", async () => {
      const globalId = "66666666-6666-6666-6666-666666666666";
      await upsertRows(db, [makeRow({ globalId })], RUN_1);

      await upsertRows(db, [makeRow({ globalId })], RUN_2);

      assertEquals(await readTimestamps(globalId), {
        insertedAt: RUN_1,
        updatedAt: RUN_1,
      });
    });

    it("bumps updated_at but not inserted_at when a data column changes", async () => {
      const globalId = "77777777-7777-7777-7777-777777777777";
      await upsertRows(db, [makeRow({ globalId, city: null })], RUN_1);

      await upsertRows(db, [makeRow({ globalId, city: "OAKVILLE" })], RUN_2);

      assertEquals(await readTimestamps(globalId), {
        insertedAt: RUN_1,
        updatedAt: RUN_2,
      });
    });
  });

  it("ignores an older run's data when a later-starting run already wrote the row", async () => {
    const globalId = "88888888-8888-8888-8888-888888888888";
    await upsertRows(db, [makeRow({ globalId, city: "OAKVILLE" })], RUN_2);

    await upsertRows(db, [makeRow({ globalId, city: "MILTON" })], RUN_1);

    const [stored] = await db.select().from(hrpsData).where(
      eq(hrpsData.globalId, globalId),
    );
    assertEquals(stored.city, "OAKVILLE");
    assertEquals(stored.insertedAt, RUN_2);
    assertEquals(stored.updatedAt, RUN_2);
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
    ], RUN_1);

    assertEquals(await getLatestDate(db), laterDate);
  });
});
