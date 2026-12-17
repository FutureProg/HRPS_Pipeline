import { assertEquals } from "@std/assert";
import { afterAll, beforeAll, beforeEach, describe, it } from "@std/testing/bdd";
import { asc } from "drizzle-orm";
import { getLatestDate, upsertRows } from "./db/client.ts";
import { hrpsData } from "./db/schema.ts";
import type { ArcgisPage } from "./arcgis_fetch.ts";
import type { DateRange } from "./date_range.ts";
import { provideSyncDeps } from "./testing/provide_sync_deps.ts";
import { runOverrideSync, runScheduledSync, type SyncDepsShape } from "./sync_job.ts";
import { runWithTestClock as runSync } from "./testing/run_with_test_clock.ts";
import { createFakeArcgis, type FakeRecord } from "./testing/fake_arcgis.ts";
import { startTestDatabase, type TestDatabase } from "./testing/test_database.ts";

// End-to-end scenarios: the real sync, the real SQL on a real Postgres, and the fake ArcGIS.
// Each scenario is a story that has happened, or could, in production.

const at = (iso: string) => new Date(iso);
const noon = (day: string) => Date.parse(`${day}T12:00:00Z`);

function record(id: string, day: string, extra: Partial<FakeRecord> = {}): FakeRecord {
  return {
    GlobalID: id,
    DATE: noon(day),
    DESCRIPTION: "MVC - PI",
    CASE_NO: null,
    LOCATION: "MAIN ST",
    CITY: "BURLINGTON",
    Latitude: "43.5",
    Longitude: "-79.8",
    ...extra,
  };
}

describe(
  "sync_job (end to end)",
  {
    sanitizeResources: false,
    sanitizeOps: false,
  },
  () => {
    let testDb: TestDatabase;
    let now = at("2026-03-10T00:00:00Z");

    beforeAll(async () => {
      testDb = await startTestDatabase();
    });
    afterAll(async () => {
      await testDb.stop();
    });
    beforeEach(async () => {
      await testDb.db.delete(hrpsData);
    });

    function depsFor(
      fetchPage: (range: DateRange, offset: number) => Promise<ArcgisPage>,
    ): SyncDepsShape {
      return {
        fetchPage,
        upsert: (rows, runStart) => upsertRows(testDb.db, rows, runStart),
        getLatestDate: () => getLatestDate(testDb.db),
        log: () => {},
        now: () => now,
      };
    }

    const stored = async () =>
      await testDb.db.select().from(hrpsData).orderBy(asc(hrpsData.globalId));
    const storedIds = async () => (await stored()).map((row) => row.globalId);

    it("first run on an empty table stores only the trailing week", async () => {
      now = at("2026-03-10T00:00:00Z");
      const fake = createFakeArcgis([
        record("old", "2026-02-20"),
        record("recent-1", "2026-03-05"),
        record("recent-2", "2026-03-09"),
      ]);

      await runSync(runScheduledSync("cron").pipe(provideSyncDeps(depsFor(fake.fetchPage))));

      assertEquals(await storedIds(), ["recent-1", "recent-2"]);
    });

    it("catches up on everything missed during a 10-day outage", async () => {
      const records = [
        record("before", "2026-03-05"),
        record("last-seen", "2026-03-09"),
        record("missed-1", "2026-03-12"),
        record("missed-2", "2026-03-15"),
        record("missed-3", "2026-03-19"),
      ];
      const fake = createFakeArcgis(records);
      now = at("2026-03-10T00:00:00Z");
      await runSync(runScheduledSync("cron").pipe(provideSyncDeps(depsFor(fake.fetchPage))));

      // The cron did not run again until the 20th, so the window must start from the newest
      // stored record instead of from a week before today.
      now = at("2026-03-20T00:00:00Z");
      await runSync(runScheduledSync("cron").pipe(provideSyncDeps(depsFor(fake.fetchPage))));

      assertEquals(await storedIds(), ["before", "last-seen", "missed-1", "missed-2", "missed-3"]);
    });

    it("applies a correction made at the source and leaves other rows alone", async () => {
      const records = [record("edited", "2026-03-08"), record("untouched", "2026-03-09")];
      const fake = createFakeArcgis(records);
      now = at("2026-03-10T00:00:00Z");
      await runSync(runScheduledSync("cron").pipe(provideSyncDeps(depsFor(fake.fetchPage))));

      records[0].DESCRIPTION = "MVC - FATALITY";
      now = at("2026-03-11T00:00:00Z");
      await runSync(runScheduledSync("cron").pipe(provideSyncDeps(depsFor(fake.fetchPage))));

      const [edited, untouched] = await stored();
      assertEquals(edited.description, "MVC - FATALITY");
      assertEquals(
        [edited.insertedAt, edited.updatedAt],
        [at("2026-03-10T00:00:00Z"), at("2026-03-11T00:00:00Z")],
      );
      assertEquals(
        [untouched.insertedAt, untouched.updatedAt],
        [at("2026-03-10T00:00:00Z"), at("2026-03-10T00:00:00Z")],
      );
    });

    it("keeps the newer run's data when two overlapping runs finish out of order", async () => {
      const range = { startDate: at("2026-03-01T00:00:00Z"), endDate: at("2026-03-10T00:00:00Z") };
      const oldSnapshot = createFakeArcgis([record("a", "2026-03-05", { CITY: "OAKVILLE" })]);
      const newSnapshot = createFakeArcgis([record("a", "2026-03-05", { CITY: "MILTON" })]);

      // Run A starts first but is held up in its fetch; run B starts later and finishes first.
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      let reachedFetch!: () => void;
      const aIsFetching = new Promise<void>((resolve) => (reachedFetch = resolve));
      now = at("2026-03-10T10:00:00Z");
      const runA = runSync(
        runOverrideSync("a", range).pipe(
          provideSyncDeps(
            depsFor(async (r, offset) => {
              reachedFetch();
              await held;
              return oldSnapshot.fetchPage(r, offset);
            }),
          ),
        ),
      );
      await aIsFetching;

      now = at("2026-03-10T11:00:00Z");
      await runSync(
        runOverrideSync("b", range).pipe(provideSyncDeps(depsFor(newSnapshot.fetchPage))),
      );
      release();
      await runA;

      const [row] = await stored();
      assertEquals(row.city, "MILTON");
      assertEquals(row.updatedAt, at("2026-03-10T11:00:00Z"));
    });

    it("recovers after a failure part way through a long backfill", async () => {
      const records = [
        record("jan", "2026-01-15"),
        record("feb", "2026-02-15"),
        record("mar", "2026-03-15"),
      ];
      const fake = createFakeArcgis(records);
      const backfill = {
        startDate: at("2026-01-01T00:00:00Z"),
        endDate: at("2026-04-01T00:00:00Z"),
      };

      // The third 30-day slice fails.
      now = at("2026-04-01T00:00:00Z");
      let failed = false;
      try {
        await runSync(
          runOverrideSync("http:override", backfill).pipe(
            provideSyncDeps(
              depsFor((range, offset) => {
                if (range.startDate >= at("2026-03-02T00:00:00Z")) {
                  return Promise.reject(new Error("ArcGIS is down"));
                }
                return fake.fetchPage(range, offset);
              }),
            ),
          ),
        );
      } catch {
        failed = true;
      }
      assertEquals(failed, true);
      // Only fully fetched slices were stored, and the newest stored date has no gap behind it.
      assertEquals(await storedIds(), ["feb", "jan"]);
      assertEquals(await getLatestDate(testDb.db), new Date(noon("2026-02-15")));

      // The next routine run starts from the newest stored date and fills the rest.
      const febBefore = (await stored()).find((row) => row.globalId === "feb")!;
      await runSync(runScheduledSync("cron").pipe(provideSyncDeps(depsFor(fake.fetchPage))));
      assertEquals(await storedIds(), ["feb", "jan", "mar"]);
      // The overlap re-fetched feb with identical data, so it was not rewritten.
      const febAfter = (await stored()).find((row) => row.globalId === "feb")!;
      assertEquals(febAfter.updatedAt, febBefore.updatedAt);
    });
  },
);
