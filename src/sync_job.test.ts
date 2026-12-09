import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import type { ArcgisPage } from "./arcgis_fetch.ts";
import type { DateRange } from "./date_range.ts";
import type { HrpsRow } from "./map_feature.ts";
import { runOverrideSync, runScheduledSync, type SyncDeps } from "./sync_job.ts";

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
  const deps: SyncDeps = {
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
    sleep: () => Promise.resolve(),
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
    const result = await runScheduledSync("cron", deps);

    assertEquals(queries.length, 1);
    assertEquals(upserts.length, 1);
    assertEquals(result.truncated, false);
    assertEquals(result.count, 1);
    assertEquals(result.startDate, day("2026-05-25"));
  });
});

describe("runOverrideSync", () => {
  it("stores slices oldest first so a stop never leaves a gap", async () => {
    // A year of slices at 4 pages each: the budget runs out part way.
    const { deps, queries, upserts, logs } = makeDeps({ pagesPerSlice: 4 });
    const result = await runOverrideSync(
      "http:override",
      { startDate: day("2025-01-01"), endDate: day("2026-01-01") },
      deps,
    );

    assertEquals(result.truncated, true);
    assertEquals(logs.includes("sync.truncated"), true);
    // Each fully fetched slice was stored before the next began.
    assertEquals(upserts.length * 4, result.pages);
    // Oldest slice first, and the first slice starts at the requested date.
    assertEquals(queries[0].range.startDate, day("2025-01-01"));
    // Resuming point is the end of the last stored slice, not the requested end.
    assertEquals(result.completedThrough! < day("2026-01-01"), true);
    // Never more pages than the subrequest budget allows.
    assertEquals(result.pages <= 44, true);
  });

  it("clamps the start to the backfill floor", async () => {
    const { deps, queries } = makeDeps({});
    await runOverrideSync(
      "http:override",
      { startDate: day("2020-01-01"), endDate: day("2023-12-05") },
      deps,
    );
    assertEquals(queries[0].range.startDate, day("2023-12-01"));
  });

  it("logs and rethrows when a page fails, keeping earlier slices stored", async () => {
    const { deps, upserts, logs } = makeDeps({ failOnCall: 2 });
    let thrown: unknown;
    try {
      await runOverrideSync(
        "http:override",
        { startDate: day("2025-01-01"), endDate: day("2025-04-01") },
        deps,
      );
    } catch (error) {
      thrown = error;
    }
    assertEquals((thrown as Error).message, "boom");
    assertEquals(logs.includes("sync.error"), true);
    assertEquals(upserts.length, 1);
  });
});

describe("page budget", () => {
  it("never fetches past the budget even when one slice keeps paginating", async () => {
    // One slice that always reports more pages.
    const { deps, upserts, logs } = makeDeps({ pagesPerSlice: 1000 });
    const result = await runOverrideSync(
      "http:override",
      { startDate: day("2026-01-01"), endDate: day("2026-01-20") },
      deps,
    );

    assertEquals(result.pages, 44);
    assertEquals(result.truncated, true);
    // The oversized slice was dropped whole, nothing stored, nothing claimed as complete.
    assertEquals(upserts.length, 0);
    assertEquals(result.completedThrough, null);
    assertEquals(logs.includes("sync.truncated"), true);
  });
});
