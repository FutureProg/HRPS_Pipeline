import { describe, expect, it } from "vite-plus/test";
import { clampStartToFloor } from "./date_range.ts";

describe("clampStartToFloor", () => {
  it("leaves the range unchanged when startDate is on or after the floor", () => {
    const range = {
      startDate: new Date("2026-01-01T00:00:00Z"),
      endDate: new Date("2026-01-31T00:00:00Z"),
    };
    const floor = new Date("2023-12-01T00:00:00Z");

    expect(clampStartToFloor(range, floor)).toEqual(range);
  });

  it("clamps startDate up to the floor when it's earlier than the floor", () => {
    const range = {
      startDate: new Date("2020-01-01T00:00:00Z"),
      endDate: new Date("2026-01-31T00:00:00Z"),
    };
    const floor = new Date("2023-12-01T00:00:00Z");

    expect(clampStartToFloor(range, floor)).toEqual({
      startDate: floor,
      endDate: range.endDate,
    });
  });
});
