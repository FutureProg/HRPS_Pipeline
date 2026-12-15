import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import fc from "fast-check";
import { sliceRange } from "./slices.ts";

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const dateArb = fc.date({
  min: new Date("2023-01-01T00:00:00Z"),
  max: new Date("2028-01-01T00:00:00Z"),
  noInvalidDate: true,
});

const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe("sliceRange", () => {
  it("keeps a short range as one slice", () => {
    const range = { startDate: day("2026-01-01"), endDate: day("2026-01-08") };
    assertEquals(sliceRange(range, 30), [range]);
  });

  it("splits a long range oldest first, sharing boundary days", () => {
    const slices = sliceRange({ startDate: day("2026-01-01"), endDate: day("2026-03-15") }, 30);
    assertEquals(slices, [
      { startDate: day("2026-01-01"), endDate: day("2026-01-31") },
      { startDate: day("2026-01-31"), endDate: day("2026-03-02") },
      { startDate: day("2026-03-02"), endDate: day("2026-03-15") },
    ]);
  });

  it("still queries a zero-length range once", () => {
    const range = { startDate: day("2026-01-01"), endDate: day("2026-01-01") };
    assertEquals(sliceRange(range, 30), [range]);
  });

  it("returns nothing for a reversed range", () => {
    assertEquals(sliceRange({ startDate: day("2026-02-01"), endDate: day("2026-01-01") }, 30), []);
  });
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
