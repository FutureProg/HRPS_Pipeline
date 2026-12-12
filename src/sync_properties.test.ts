import fc from "fast-check";
import { describe, it } from "@std/testing/bdd";
import type { HrpsRow } from "./map_feature.ts";
import { runOverrideSync, type SyncDeps } from "./sync_job.ts";
import { createFakeArcgis, type FakeRecord } from "./testing/fake_arcgis.ts";

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const BASE = Date.parse("2024-06-01T00:00:00.000Z");

// Written out here on purpose: the test must not borrow the list from the code it checks.
const TRAFFIC = [
  "MVC - PI",
  "THEFT OF BICYCLE",
  "ROADSIDE TEST",
  "MVC - HIT & RUN",
  "DANGEROUS OPERATION - TRAFFIC",
  "MVC - FATALITY",
  "IMPAIRED DRIVING",
];
const OTHER = ["ASSAULT", "THEFT OVER", "BREAK AND ENTER", "MISSING PERSON"];

function isTraffic(description: string): boolean {
  const trimmed = description.trim();
  return TRAFFIC.includes(trimmed) || trimmed.includes("MVC");
}

const recordsArb = (maxRecords: number, spanDays: number, minRecords = 0) =>
  fc
    .array(
      fc.record({
        // Few distinct days, so many records tie on DATE; half sit exactly on midnight.
        day: fc.integer({ min: -2, max: spanDays + 2 }),
        msIntoDay: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: MS_PER_DAY - 1 })),
        description: fc.constantFrom(...TRAFFIC, ...OTHER),
        padded: fc.boolean(),
      }),
      { minLength: minRecords, maxLength: maxRecords },
    )
    .map((items): FakeRecord[] =>
      items.map((item, index) => ({
        GlobalID: `id-${index}`,
        DATE: BASE + item.day * MS_PER_DAY + item.msIntoDay,
        DESCRIPTION: (item.padded ? " " : "") + item.description,
        CASE_NO: null,
        LOCATION: null,
        CITY: null,
        Latitude: "43.5",
        Longitude: "-79.8",
      })),
    );

function memorySink() {
  const upserts: HrpsRow[][] = [];
  const deps = (fetchPage: SyncDeps["fetchPage"]): SyncDeps => ({
    fetchPage,
    upsert: (rows) => {
      upserts.push(rows);
      return Promise.resolve();
    },
    getLatestDate: () => Promise.resolve(null),
    sleep: () => Promise.resolve(),
    log: () => {},
    now: () => new Date(BASE + 400 * MS_PER_DAY),
  });
  return { upserts, deps };
}

/** What should be stored for a range: matching records between the two midnights, inclusive. */
function expectedIds(records: FakeRecord[], startMs: number, endMs: number): Set<string> {
  return new Set(
    records
      .filter((r) => r.DATE >= startMs && r.DATE <= endMs && isTraffic(r.DESCRIPTION))
      .map((r) => r.GlobalID),
  );
}

describe("sync against a fake ArcGIS (properties)", () => {
  it("stores every matching record in the range, whatever the page size", async () => {
    await fc.assert(
      fc.asyncProperty(
        recordsArb(600, 90),
        fc.integer({ min: 0, max: 90 }),
        fc.integer({ min: 1, max: 100 }),
        async (records, lengthDays, serverMaxRecords) => {
          const fake = createFakeArcgis(records, { serverMaxRecords });
          const { upserts, deps } = memorySink();
          const startMs = BASE;
          const endMs = BASE + lengthDays * MS_PER_DAY;

          const result = await runOverrideSync(
            "test",
            { startDate: new Date(startMs), endDate: new Date(endMs) },
            deps(fake.fetchPage),
          );

          const stored = upserts.flat().map((row) => row.globalId);
          const want = expectedIds(records, startMs, endMs);
          // Nothing missing, nothing extra.
          if (result.truncated) return; // the budget ran out; the resume property covers this
          if (new Set(stored).size !== want.size || ![...want].every((id) => stored.includes(id))) {
            throw new Error(`stored ${new Set(stored).size} ids, expected ${want.size}`);
          }
          // A record is fetched twice only when it sits exactly on a slice boundary.
          const seen = new Map<string, number>();
          for (const id of stored) seen.set(id, (seen.get(id) ?? 0) + 1);
          for (const [id, times] of seen) {
            const date = records.find((r) => r.GlobalID === id)!.DATE;
            if (times > 1 && (date - startMs) % (30 * MS_PER_DAY) !== 0) {
              throw new Error(`${id} stored ${times} times but is not on a slice boundary`);
            }
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it("covers everything when a truncated run is repeated from where it stopped", async () => {
    await fc.assert(
      fc.asyncProperty(recordsArb(800, 700), async (records) => {
        const fake = createFakeArcgis(records);
        const { upserts, deps } = memorySink();
        const startMs = BASE;
        const endMs = BASE + 700 * MS_PER_DAY;

        let from = new Date(startMs);
        for (let run = 0; run < 50; run++) {
          const result = await runOverrideSync(
            "test",
            { startDate: from, endDate: new Date(endMs) },
            deps(fake.fetchPage),
          );
          if (!result.truncated) break;
          // A truncated run must have made progress, or the next run would repeat it forever.
          if (result.completedThrough === null) throw new Error("truncated with no progress");
          from = result.completedThrough;
        }

        const stored = new Set(upserts.flat().map((row) => row.globalId));
        const want = expectedIds(records, startMs, endMs);
        if (stored.size !== want.size || ![...want].every((id) => stored.has(id))) {
          throw new Error(`stored ${stored.size} ids, expected ${want.size}`);
        }
      }),
      { numRuns: 50 },
    );
  });

  // Known risk, not yet fixed: the query sorts by DATE DESC alone, so records that share a DATE
  // may come back in a different order on each page request, and offset paging then skips or
  // repeats them. A real server mostly keeps one order, so this is the worst case ArcGIS allows.
  // Flip `it.fails` to `it` once the query gets a unique tiebreaker (such as OBJECTID).
  it.fails("survives ties on DATE even when the server reorders them between requests", async () => {
    await fc.assert(
      fc.asyncProperty(
        // Enough records, and small enough pages, that a page boundary lands inside a tie.
        recordsArb(300, 4, 40),
        fc.integer(),
        fc.integer({ min: 2, max: 20 }),
        async (records, seed, serverMaxRecords) => {
          const fake = createFakeArcgis(records, {
            tieOrder: "reshuffled",
            seed,
            serverMaxRecords,
          });
          const { upserts, deps } = memorySink();
          await runOverrideSync(
            "test",
            { startDate: new Date(BASE), endDate: new Date(BASE + 4 * MS_PER_DAY) },
            deps(fake.fetchPage),
          );
          const stored = new Set(upserts.flat().map((row) => row.globalId));
          const want = expectedIds(records, BASE, BASE + 4 * MS_PER_DAY);
          if (stored.size !== want.size) throw new Error("records skipped between pages");
        },
      ),
      { numRuns: 200 },
    );
  });
});
