import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { sliceRange } from "./slices.ts";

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
