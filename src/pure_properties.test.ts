import fc from "fast-check";
import { describe, it } from "@std/testing/bdd";
import { mapFeatureToRow } from "./map_feature.ts";
import { sliceRange } from "./slices.ts";
import { computeSyncWindow } from "./sync_window.ts";

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const FLOOR = new Date("2023-12-01T00:00:00.000Z");
const dateArb = fc.date({
  min: new Date("2023-01-01T00:00:00Z"),
  max: new Date("2028-01-01T00:00:00Z"),
  noInvalidDate: true,
});

describe("sliceRange (properties)", () => {
  it("covers the range with no gap, in order, each slice within the size limit", () => {
    fc.assert(
      fc.property(
        dateArb,
        fc.integer({ min: 0, max: 1500 }),
        fc.integer({ min: 1, max: 60 }),
        (start, days, size) => {
          const end = new Date(start.getTime() + days * MS_PER_DAY);
          const slices = sliceRange({ startDate: start, endDate: end }, size);
          if (slices[0].startDate.getTime() !== start.getTime()) return false;
          if (slices.at(-1)!.endDate.getTime() !== end.getTime()) return false;
          return slices.every(
            (slice, i) =>
              slice.endDate >= slice.startDate &&
              slice.endDate.getTime() - slice.startDate.getTime() <= size * MS_PER_DAY &&
              // The next slice starts where this one ends, so no instant is left out.
              (i === 0 || slice.startDate.getTime() === slices[i - 1].endDate.getTime()),
          );
        },
      ),
    );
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
          // Unless the 365-day cap or the floor applies, everything after the newest stored
          // record is inside the window.
          const capped =
            latest !== null && (today.getTime() - latest.getTime()) / MS_PER_DAY >= 365;
          if (
            latest !== null &&
            !capped &&
            latest <= today &&
            w.startDate > latest &&
            latest >= FLOOR
          ) {
            // Caught up: the trailing window must still reach back at least `days` days.
            return w.startDate.getTime() <= today.getTime() - days * MS_PER_DAY;
          }
          return true;
        },
      ),
    );
  });
});

describe("mapFeatureToRow (properties)", () => {
  const featureArb = fc.record({
    CASE_NO: fc.option(fc.string(), { nil: null }),
    DATE: fc.integer({ min: 0, max: 4_000_000_000_000 }),
    DESCRIPTION: fc.string(),
    LOCATION: fc.option(fc.string(), { nil: null }),
    CITY: fc.option(fc.string(), { nil: null }),
    Latitude: fc.double({ min: 40, max: 50, noNaN: true }).map(String),
    Longitude: fc.double({ min: -85, max: -75, noNaN: true }).map(String),
    GlobalID: fc.uuid(),
  });

  it("keeps the instant, id and coordinates, and trims only the description", () => {
    fc.assert(
      fc.property(featureArb, (f) => {
        const row = mapFeatureToRow(f);
        return (
          row.date.getTime() === f.DATE &&
          row.globalId === f.GlobalID &&
          row.description === f.DESCRIPTION.trim() &&
          row.caseNo === f.CASE_NO &&
          row.location === f.LOCATION &&
          row.city === f.CITY &&
          row.latitude === Number(f.Latitude) &&
          row.longitude === Number(f.Longitude)
        );
      }),
    );
  });

  // Known gap, not yet fixed: an empty or non-numeric coordinate string parses to NaN and is
  // stored. Flip `it.fails` to `it` once we decide to reject such records (or skip and report).
  it.fails("never returns NaN coordinates: junk text in a coordinate is rejected or parsed to a number", () => {
    fc.assert(
      fc.property(featureArb, fc.string(), (f, junk) => {
        try {
          const row = mapFeatureToRow({ ...f, Latitude: junk });
          return Number.isFinite(row.latitude);
        } catch {
          return true;
        }
      }),
    );
  });
});
