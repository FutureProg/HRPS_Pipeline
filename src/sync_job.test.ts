import { describe, expect, it } from "vite-plus/test";
import fc from "fast-check";
import { Effect } from "effect";
import { ArcgisHttpError, type ArcgisPage } from "./arcgis_fetch.ts";
import { describeError } from "./describe_error.ts";
import { DatabaseError, FeatureShapeError, reportedError } from "./sync_errors.ts";
import type { DateRange } from "./date_range.ts";
import type { HrpsRow } from "./map_feature.ts";
import { provideSyncDeps } from "./testing/provide_sync_deps.ts";
import { runOverrideSync, runScheduledSync, type SyncDepsShape } from "./sync_job.ts";
import { runWithTestClock as runSync } from "./testing/run_with_test_clock.ts";
import { createFakeArcgis, type FakeRecord } from "./testing/fake_arcgis.ts";

const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

function attributes(id: string) {
  return {
    CASE_NO: null,
    DATE: day("2026-01-01").getTime(),
    DESCRIPTION: "MVC - PI",
    LOCATION: null,
    CITY: null,
    Latitude: "43.5",
    Longitude: "-79.8",
    GlobalID: id,
  };
}

function makeDeps(opts: { pagesPerSlice?: number; latest?: Date | null; failOnCall?: number }) {
  const queries: { range: DateRange; offset: number }[] = [];
  const upserts: HrpsRow[][] = [];
  const logs: string[] = [];
  const pagesPerSlice = opts.pagesPerSlice ?? 1;
  let fetches = 0;
  const deps: SyncDepsShape = {
    fetchPage: (range, offset): Promise<ArcgisPage> => {
      fetches += 1;
      if (opts.failOnCall === fetches) return Promise.reject(new Error("boom"));
      queries.push({ range, offset });
      const pageIndex = offset / 1;
      const more = pageIndex + 1 < pagesPerSlice;
      return Promise.resolve({
        features: [{ attributes: attributes(`${fetches}`) }],
        exceededTransferLimit: more,
      });
    },
    upsert: (rows) => {
      upserts.push(rows);
      return Promise.resolve();
    },
    getLatestDate: () => Promise.resolve(opts.latest ?? null),
    log: (event) => {
      logs.push(event);
    },
    now: () => day("2026-06-01"),
  };
  return { deps, queries, upserts, logs };
}

describe("runScheduledSync", () => {
  it("syncs the trailing week as one slice when caught up", async () => {
    const { deps, queries, upserts } = makeDeps({ latest: day("2026-05-30") });
    const result = await runSync(runScheduledSync("cron").pipe(provideSyncDeps(deps)));

    expect(queries.length).toEqual(1);
    expect(upserts.length).toEqual(1);
    expect(result.truncated).toEqual(false);
    expect(result.count).toEqual(1);
    expect(result.startDate).toEqual(day("2026-05-25"));
  });
});

describe("bad coordinates", () => {
  const withCoordinates = (id: string, Latitude: string, Longitude: string) => ({
    ...attributes(id),
    OBJECTID: 7,
    Latitude,
    Longitude,
  });

  function depsWith(features: Record<string, unknown>[]) {
    const { deps, upserts } = makeDeps({});
    const logged: { event: string; fields: Record<string, unknown>; level?: string }[] = [];
    return {
      upserts,
      logged,
      deps: {
        ...deps,
        fetchPage: () =>
          Promise.resolve({
            features: features.map((attributes) => ({ attributes })),
            exceededTransferLimit: false,
          }),
        log: (event: string, fields: Record<string, unknown> = {}, level?: string) => {
          logged.push({ event, fields, level });
        },
      } as SyncDepsShape,
    };
  }

  it("stores the good records, skips the bad ones and reports them as an error", async () => {
    const { deps, upserts, logged } = depsWith([
      withCoordinates("good", "43.5", "-79.8"),
      withCoordinates("empty", "", "-79.8"),
      withCoordinates("junk", "43.5", "n/a"),
    ]);

    const result = await runSync(runScheduledSync("cron").pipe(provideSyncDeps(deps)));

    expect(upserts.flat().map((row) => row.globalId)).toEqual(["good"]);
    expect(result.count).toEqual(1);
    expect(result.skipped).toEqual(2);
    const report = logged.find((entry) => entry.event === "sync.records_skipped");
    expect(report?.level).toEqual("error");
    expect(report?.fields.skipped).toEqual(2);
    expect(
      ((report?.fields.records ?? []) as { globalId: string }[]).map((r) => r.globalId),
    ).toEqual(["empty", "junk"]);
  });

  it("still fails the run when a record has the wrong shape", async () => {
    const { deps } = depsWith([{ ...attributes("odd"), Latitude: 43.5 }]);
    let failed = false;
    try {
      await runSync(runScheduledSync("cron").pipe(provideSyncDeps(deps)));
    } catch {
      failed = true;
    }
    expect(failed).toEqual(true);
  });
});

describe("typed failures", () => {
  const oneSlice = { startDate: day("2026-01-01"), endDate: day("2026-01-20") };
  const failureOf = (deps: SyncDepsShape) =>
    runSync(Effect.flip(runOverrideSync("test", oneSlice)).pipe(provideSyncDeps(deps)));

  it("fails with a DatabaseError holding the driver's error when the upsert fails", async () => {
    const { deps } = makeDeps({});
    const driver = Object.assign(new Error("permission denied"), { code: "42501" });
    deps.upsert = () => Promise.reject(driver);
    const logged: Record<string, unknown>[] = [];
    deps.log = (event, fields = {}) => {
      if (event === "sync.error") logged.push(fields);
    };

    const error = await failureOf(deps);

    expect(error instanceof DatabaseError).toEqual(true);
    expect((error as DatabaseError).cause).toEqual(driver);
    // The log shows the driver's error itself, not the wrapper around it.
    expect(logged.length).toEqual(1);
    expect(logged[0].error).toEqual("permission denied");
    expect(logged[0].errorDetail).toEqual(JSON.stringify(describeError(driver)));
  });

  it("fails with a DatabaseError when the newest stored date cannot be read", async () => {
    const { deps } = makeDeps({});
    deps.getLatestDate = () => Promise.reject(new Error("connection refused"));

    const error = await runSync(Effect.flip(runScheduledSync("cron")).pipe(provideSyncDeps(deps)));

    expect(error instanceof DatabaseError).toEqual(true);
  });

  it("fails with a FeatureShapeError when a record has the wrong shape", async () => {
    const { deps } = makeDeps({});
    deps.fetchPage = () =>
      Promise.resolve({ features: [{ attributes: { ...attributes("odd"), Latitude: 43.5 } }] });

    const error = await failureOf(deps);

    expect(error instanceof FeatureShapeError).toEqual(true);
  });

  it("reports the error behind a wrapper", () => {
    const cause = new Error("boom");
    expect(reportedError(new DatabaseError({ cause }))).toEqual(cause);
    expect(reportedError(new FeatureShapeError({ cause }))).toEqual(cause);
    const arcgis = new ArcgisHttpError({ message: "HTTP 400", status: 400 });
    expect(reportedError(arcgis)).toEqual(arcgis);
  });
});

describe("runOverrideSync", () => {
  it("stores slices oldest first so a stop never leaves a gap", async () => {
    // A year of slices at 4 pages each: the budget runs out part way.
    const { deps, queries, upserts, logs } = makeDeps({ pagesPerSlice: 4 });
    const result = await runSync(
      runOverrideSync("http:override", {
        startDate: day("2025-01-01"),
        endDate: day("2026-01-01"),
      }).pipe(provideSyncDeps(deps)),
    );

    expect(result.truncated).toEqual(true);
    expect(logs.includes("sync.truncated")).toEqual(true);
    // Each fully fetched slice was stored before the next began.
    expect(upserts.length * 4).toEqual(result.pages);
    // Oldest slice first, and the first slice starts at the requested date.
    expect(queries[0].range.startDate).toEqual(day("2025-01-01"));
    // Resuming point is the end of the last stored slice, not the requested end.
    expect(result.completedThrough! < day("2026-01-01")).toEqual(true);
    // Never more pages than the subrequest budget allows.
    expect(result.pages <= 44).toEqual(true);
  });

  it("clamps the start to the backfill floor", async () => {
    const { deps, queries } = makeDeps({});
    await runSync(
      runOverrideSync("http:override", {
        startDate: day("2020-01-01"),
        endDate: day("2023-12-05"),
      }).pipe(provideSyncDeps(deps)),
    );
    expect(queries[0].range.startDate).toEqual(day("2023-12-01"));
  });

  it("logs and rethrows when a page fails, keeping earlier slices stored", async () => {
    const { deps, upserts, logs } = makeDeps({ failOnCall: 2 });
    let thrown: unknown;
    try {
      await runSync(
        runOverrideSync("http:override", {
          startDate: day("2025-01-01"),
          endDate: day("2025-04-01"),
        }).pipe(provideSyncDeps(deps)),
      );
    } catch (error) {
      thrown = error;
    }
    expect((thrown as Error).message).toEqual("boom");
    expect(logs.includes("sync.error")).toEqual(true);
    expect(upserts.length).toEqual(1);
  });
});

describe("page budget", () => {
  it("never fetches past the budget even when one slice keeps paginating", async () => {
    // One slice that always reports more pages.
    const { deps, upserts, logs } = makeDeps({ pagesPerSlice: 1000 });
    const result = await runSync(
      runOverrideSync("http:override", {
        startDate: day("2026-01-01"),
        endDate: day("2026-01-20"),
      }).pipe(provideSyncDeps(deps)),
    );

    expect(result.pages).toEqual(44);
    expect(result.truncated).toEqual(true);
    // The oversized slice was dropped whole, nothing stored, nothing claimed as complete.
    expect(upserts.length).toEqual(0);
    expect(result.completedThrough).toEqual(null);
    expect(logs.includes("sync.truncated")).toEqual(true);
  });
});

describe("retries and the page budget", () => {
  const unavailable = () =>
    Promise.reject(new ArcgisHttpError({ message: "ArcGIS request failed: 503", status: 503 }));
  const oneSlice = { startDate: day("2026-01-01"), endDate: day("2026-01-20") };

  it("counts every attempt as a subrequest", async () => {
    const { deps, upserts, logs } = makeDeps({});
    const answer = deps.fetchPage;
    let attempts = 0;
    deps.fetchPage = (range, offset, signal) => {
      attempts += 1;
      return attempts <= 2 ? unavailable() : answer(range, offset, signal);
    };

    const result = await runSync(runOverrideSync("test", oneSlice).pipe(provideSyncDeps(deps)));

    expect(result.pages).toEqual(3);
    expect(result.truncated).toEqual(false);
    expect(upserts.length).toEqual(1);
    expect(logs.filter((event) => event === "arcgis.attempt_failed").length).toEqual(2);
  });

  it("never passes the budget with retries, and stops with truncated true", async () => {
    // Every page needs a second try, and the slice never ends.
    const { deps, upserts, logs } = makeDeps({ pagesPerSlice: 1000 });
    const answer = deps.fetchPage;
    let attempts = 0;
    deps.fetchPage = (range, offset, signal) => {
      attempts += 1;
      return attempts % 2 === 1 ? unavailable() : answer(range, offset, signal);
    };

    const result = await runSync(runOverrideSync("test", oneSlice).pipe(provideSyncDeps(deps)));

    expect(attempts).toEqual(44);
    expect(result.pages).toEqual(44);
    expect(result.truncated).toEqual(true);
    expect(upserts.length).toEqual(0);
    expect(logs.includes("sync.truncated")).toEqual(true);
  });

  it("fails with the typed error once the retries are used up", async () => {
    const { deps } = makeDeps({});
    const logged: Record<string, unknown>[] = [];
    let attempts = 0;
    deps.fetchPage = () => {
      attempts += 1;
      return unavailable();
    };
    deps.log = (event, fields = {}) => {
      if (event === "sync.error") logged.push(fields);
    };

    let thrown: unknown;
    try {
      await runSync(runOverrideSync("test", oneSlice).pipe(provideSyncDeps(deps)));
    } catch (error) {
      thrown = error;
    }

    expect(attempts).toEqual(4);
    expect(thrown instanceof ArcgisHttpError).toEqual(true);
    expect(logged.length).toEqual(1);
    expect(logged[0].error).toEqual("ArcGIS request failed: 503");
    expect(JSON.parse(logged[0].errorDetail as string).name).toEqual("ArcgisHttpError");
  });
});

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
        OBJECTID: index + 1,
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
  const deps = (fetchPage: SyncDepsShape["fetchPage"]): SyncDepsShape => ({
    fetchPage,
    upsert: (rows) => {
      upserts.push(rows);
      return Promise.resolve();
    },
    getLatestDate: () => Promise.resolve(null),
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

          const result = await runSync(
            runOverrideSync("test", {
              startDate: new Date(startMs),
              endDate: new Date(endMs),
            }).pipe(provideSyncDeps(deps(fake.fetchPage))),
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
          const result = await runSync(
            runOverrideSync("test", { startDate: from, endDate: new Date(endMs) }).pipe(
              provideSyncDeps(deps(fake.fetchPage)),
            ),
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

  // The query sorts by DATE DESC, OBJECTID ASC. Without the unique OBJECTID tiebreak, records
  // that share a DATE could come back in a different order on each page request, and offset
  // paging would skip or repeat them. The fake reshuffles ties unless the query pins the order.
  it("survives ties on DATE even when the server reorders them between requests", async () => {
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
          await runSync(
            runOverrideSync("test", {
              startDate: new Date(BASE),
              endDate: new Date(BASE + 4 * MS_PER_DAY),
            }).pipe(provideSyncDeps(deps(fake.fetchPage))),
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
