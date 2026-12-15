import fc from "fast-check";
import { assertEquals } from "@std/assert";
import { afterAll, beforeAll, describe, it } from "@std/testing/bdd";
import { eq, getColumns } from "drizzle-orm";
import { startTestDatabase, type TestDatabase } from "../testing/test_database.ts";
import { type Db, getLatestDate, upsertRows } from "./client.ts";
import { hrpsData } from "./schema.ts";
import type { HrpsRow } from "../map_feature.ts";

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

describe(
  "db/client (integration)",
  {
    sanitizeResources: false,
    sanitizeOps: false,
  },
  () => {
    let testDb: TestDatabase;
    let db: Db;

    beforeAll(async () => {
      testDb = await startTestDatabase();
      db = testDb.db;
    });

    afterAll(async () => {
      await testDb.stop();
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

      const [stored] = await db.select().from(hrpsData).where(eq(hrpsData.globalId, row.globalId));
      assertEquals(stored.description, "MVC - HIT & RUN");
      assertEquals(stored.caseNo, row.caseNo);
      assertEquals(stored.city, row.city);
    });

    it("updates the existing row instead of duplicating it when globalId matches", async () => {
      const globalId = "22222222-2222-2222-2222-222222222222";
      await upsertRows(db, [makeRow({ globalId, description: "MVC - PI" })], RUN_1);

      await upsertRows(db, [makeRow({ globalId, description: "MVC - FATALITY" })], RUN_2);

      const rows = await db.select().from(hrpsData).where(eq(hrpsData.globalId, globalId));
      assertEquals(rows.length, 1);
      assertEquals(rows[0].description, "MVC - FATALITY");
    });

    describe("insert and update timestamps", () => {
      const readTimestamps = async (globalId: string) => {
        const [r] = await db
          .select({
            insertedAt: hrpsData.insertedAt,
            updatedAt: hrpsData.updatedAt,
          })
          .from(hrpsData)
          .where(eq(hrpsData.globalId, globalId));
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

      const [stored] = await db.select().from(hrpsData).where(eq(hrpsData.globalId, globalId));
      assertEquals(stored.city, "OAKVILLE");
      assertEquals(stored.insertedAt, RUN_2);
      assertEquals(stored.updatedAt, RUN_2);
    });

    it("returns the max stored date from getLatestDate", async () => {
      const laterDate = new Date("2030-06-01T00:00:00Z");
      await upsertRows(
        db,
        [
          makeRow({
            globalId: "33333333-3333-3333-3333-333333333333",
            date: new Date("2030-01-01T00:00:00Z"),
          }),
          makeRow({
            globalId: "44444444-4444-4444-4444-444444444444",
            date: laterDate,
          }),
        ],
        RUN_1,
      );

      assertEquals(await getLatestDate(db), laterDate);
    });

    it("has the table and columns that schema.ts declares", async () => {
      // The migrations are the source of truth for production; schema.ts is what the code uses.
      const actual = await testDb.db.$client`
      select column_name, is_nullable from information_schema.columns
      where table_schema = 'safe_streets_halton' and table_name = 'hrps_data'
      order by column_name`;
      const declared = Object.values(getColumns(hrpsData))
        .map((column) => ({ column_name: column.name, is_nullable: column.notNull ? "NO" : "YES" }))
        .sort((a, b) => a.column_name.localeCompare(b.column_name));
      assertEquals(
        actual.map((r) => ({ column_name: r.column_name, is_nullable: r.is_nullable })),
        declared,
      );
    });

    it("stores a batch of 6,000 rows in one statement", async () => {
      // Postgres allows 65,534 parameters per statement and each row uses 10, so about 6,500 rows
      // is the ceiling. A 30-day slice is a few hundred, far below it.
      await db.delete(hrpsData);
      const rows = Array.from({ length: 6000 }, (_, i) => makeRow({ globalId: `bulk-${i}` }));
      await upsertRows(db, rows, RUN_1);
      const [{ count }] = await testDb.db
        .$client`select count(*)::int as count from safe_streets_halton.hrps_data`;
      assertEquals(count, 6000);
    });

    it("fails loudly, and stores nothing, when one batch holds the same globalId twice", async () => {
      // Postgres refuses to update one row twice in a statement. Paging with tied dates could
      // produce such a batch, so the run fails instead of silently dropping a record.
      await db.delete(hrpsData);
      let thrown: unknown;
      try {
        await upsertRows(
          db,
          [makeRow({ globalId: "dup" }), makeRow({ globalId: "dup", city: "X" })],
          RUN_1,
        );
      } catch (error) {
        thrown = error;
      }
      assertEquals(thrown !== undefined, true);
      assertEquals((await db.select().from(hrpsData)).length, 0);
    });

    it("matches a simple model after any sequence of runs (property)", async () => {
      // The model: a row is inserted on first sight; an existing row changes only when the run
      // started at or after its last write AND some data column differs; inserted_at never moves.
      const BASE = Date.parse("2026-03-01T00:00:00Z");
      // Each id gets one of three whole-row variants, so a re-upsert is often identical (the case
      // that must not bump updated_at) and sometimes differs in exactly some columns.
      const VARIANTS = [
        {
          caseNo: null,
          city: null,
          description: "MVC - PI",
          location: null,
          latitude: 43.1,
          day: 1,
        },
        {
          caseNo: "1",
          city: "OAKVILLE",
          description: "MVC - PI",
          location: "MAIN ST",
          latitude: 43.1,
          day: 1,
        },
        {
          caseNo: "1",
          city: "OAKVILLE",
          description: "MVC - FATALITY",
          location: "MAIN ST",
          latitude: 43.2,
          day: 2,
        },
      ];
      const rowArb = fc
        .record({
          id: fc.constantFrom("a", "b", "c", "d"),
          variant: fc.integer({ min: 0, max: VARIANTS.length - 1 }),
        })
        .map(({ id, variant }) => ({ id, ...VARIANTS[variant] }));
      const runArb = fc.record({
        // Run starts are not in order: a later-numbered run can start earlier.
        minute: fc.integer({ min: 0, max: 20 }),
        batch: fc.uniqueArray(rowArb, { selector: (r) => r.id, minLength: 1, maxLength: 4 }),
      });

      await fc.assert(
        fc.asyncProperty(fc.array(runArb, { minLength: 1, maxLength: 8 }), async (runs) => {
          await db.delete(hrpsData);
          type Model = { data: string; inserted: number; updated: number };
          const model = new Map<string, Model>();

          for (const run of runs) {
            const runStart = new Date(BASE + run.minute * 60_000);
            const rows: HrpsRow[] = run.batch.map((r) => ({
              caseNo: r.caseNo,
              date: new Date(BASE + r.day * 86_400_000),
              description: r.description,
              location: r.location,
              city: r.city,
              latitude: r.latitude,
              longitude: -79.1,
              globalId: r.id,
            }));
            await upsertRows(db, rows, runStart);

            for (const row of rows) {
              const data = JSON.stringify({ ...row, globalId: undefined });
              const existing = model.get(row.globalId);
              if (!existing) {
                model.set(row.globalId, {
                  data,
                  inserted: runStart.getTime(),
                  updated: runStart.getTime(),
                });
              } else if (existing.updated <= runStart.getTime() && existing.data !== data) {
                existing.data = data;
                existing.updated = runStart.getTime();
              }
            }
          }

          const stored = await db.select().from(hrpsData);
          assertEquals(stored.length, model.size);
          for (const row of stored) {
            const expected = model.get(row.globalId)!;
            const { insertedAt, updatedAt, globalId: _id, ...rest } = row;
            assertEquals(JSON.stringify({ ...rest, globalId: undefined }), expected.data);
            assertEquals(
              [insertedAt.getTime(), updatedAt.getTime()],
              [expected.inserted, expected.updated],
            );
          }
        }),
        { numRuns: 40 },
      );
    });
  },
);
