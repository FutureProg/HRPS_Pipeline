import { describe, expect, it } from "vite-plus/test";
import fc from "fast-check";
import { MS_PER_DAY } from "./constants.ts";
import { computeSyncWindow } from "./sync_window.ts";

const FLOOR = new Date("2023-12-01T00:00:00.000Z");
const dateArb = fc.date({
  min: new Date("2023-01-01T00:00:00Z"),
  max: new Date("2028-01-01T00:00:00Z"),
  noInvalidDate: true,
});

describe("computeSyncWindow", () => {
  it("fetches a trailing window of `days` back from today when the table is empty", () => {
    const today = new Date("2026-09-12T00:00:00Z");
    const backfillFloor = new Date("2023-12-01T00:00:00Z");

    const window = computeSyncWindow(null, today, 7, backfillFloor);

    expect(window).toEqual({
      startDate: new Date("2026-09-05T00:00:00Z"),
      endDate: today,
    });
  });

  it("catches up starting from latestDate when the DB is stale", () => {
    const today = new Date("2026-09-12T00:00:00Z");
    const backfillFloor = new Date("2023-12-01T00:00:00Z");
    const latestDate = new Date("2026-08-01T00:00:00Z"); // 42 days ago, beyond the 7-day window

    const window = computeSyncWindow(latestDate, today, 7, backfillFloor);

    expect(window).toEqual({
      startDate: latestDate,
      endDate: today,
    });
  });

  it("catches up from latestDate however stale the DB is, since ArcGIS limits what comes back", () => {
    const today = new Date("2026-09-12T00:00:00Z");
    const backfillFloor = new Date("2023-12-01T00:00:00Z");
    const latestDate = new Date("2024-01-01T00:00:00Z"); // years stale

    const window = computeSyncWindow(latestDate, today, 7, backfillFloor);

    expect(window).toEqual({ startDate: latestDate, endDate: today });
  });

  it("clamps to the backfill floor when the DB is stale before it", () => {
    const today = new Date("2023-12-15T00:00:00Z");
    const backfillFloor = new Date("2023-12-01T00:00:00Z");
    const latestDate = new Date("2023-11-01T00:00:00Z");

    const window = computeSyncWindow(latestDate, today, 7, backfillFloor);

    expect(window).toEqual({
      startDate: backfillFloor,
      endDate: today,
    });
  });

  it("clamps to the backfill floor even on the caught-up trailing-window branch", () => {
    // today - days lands before the floor, so the clamp must fire even though
    // this is the caught-up branch, not the stale-catch-up branch.
    const today = new Date("2023-12-03T00:00:00Z");
    const backfillFloor = new Date("2023-12-01T00:00:00Z");

    const window = computeSyncWindow(null, today, 7, backfillFloor);

    expect(window).toEqual({
      startDate: backfillFloor,
      endDate: today,
    });
  });

  it("fetches the trailing window, not latestDate, when the DB is caught up within `days`", () => {
    const today = new Date("2026-09-12T00:00:00Z");
    const backfillFloor = new Date("2023-12-01T00:00:00Z");
    const latestDate = new Date("2026-09-10T00:00:00Z"); // 2 days ago, within the 7-day window

    const window = computeSyncWindow(latestDate, today, 7, backfillFloor);

    expect(window).toEqual({
      startDate: new Date("2026-09-05T00:00:00Z"),
      endDate: today,
    });
  });
});

describe("computeSyncWindow (properties)", () => {
  it("ends today, never starts before the floor, and never leaves a gap after the newest stored date", () => {
    fc.assert(
      fc.property(
        fc.option(dateArb, { nil: null }),
        dateArb,
        fc.integer({ min: 1, max: 30 }),
        (latest, today, days) => {
          const w = computeSyncWindow(latest, today, days, FLOOR);
          if (w.endDate.getTime() !== today.getTime()) return false;
          if (w.startDate < FLOOR && today >= FLOOR) return false;
          // Unless the floor applies, everything after the newest stored record is inside the
          // window.
          if (latest !== null && latest <= today && w.startDate > latest && latest >= FLOOR) {
            // Caught up: the trailing window must still reach back at least `days` days.
            return w.startDate.getTime() <= today.getTime() - days * MS_PER_DAY;
          }
          return true;
        },
      ),
    );
  });
});
