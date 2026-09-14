import { assertEquals } from "@std/assert";
import { computeSyncWindow } from "./sync_window.ts";

Deno.test("computeSyncWindow: empty table fetches a trailing window of `days` back from today", () => {
  const today = new Date("2026-09-12T00:00:00Z");
  const backfillFloor = new Date("2023-12-01T00:00:00Z");

  const window = computeSyncWindow(null, today, 7, backfillFloor);

  assertEquals(window, {
    startDate: new Date("2026-09-05T00:00:00Z"),
    endDate: today,
  });
});

Deno.test("computeSyncWindow: stale DB catches up starting from latestDate", () => {
  const today = new Date("2026-09-12T00:00:00Z");
  const backfillFloor = new Date("2023-12-01T00:00:00Z");
  const latestDate = new Date("2026-08-01T00:00:00Z"); // 42 days ago, beyond the 7-day window

  const window = computeSyncWindow(latestDate, today, 7, backfillFloor);

  assertEquals(window, {
    startDate: latestDate,
    endDate: today,
  });
});

Deno.test("computeSyncWindow: stale DB beyond 365 days caps the catch-up window at 365 days", () => {
  const today = new Date("2026-09-12T00:00:00Z");
  const backfillFloor = new Date("2023-12-01T00:00:00Z");
  const latestDate = new Date("2024-01-01T00:00:00Z"); // years stale

  const window = computeSyncWindow(latestDate, today, 7, backfillFloor);

  assertEquals(window, {
    startDate: new Date("2025-09-13T00:00:00Z"), // today - 365 + 1 days
    endDate: today,
  });
});

Deno.test("computeSyncWindow: stale DB before the backfill floor clamps to the floor", () => {
  // Gap is > `days` but < 365, so the 365-day cap doesn't fire and the floor clamp
  // is what has to bring startDate forward.
  const today = new Date("2023-12-15T00:00:00Z");
  const backfillFloor = new Date("2023-12-01T00:00:00Z");
  const latestDate = new Date("2023-11-01T00:00:00Z");

  const window = computeSyncWindow(latestDate, today, 7, backfillFloor);

  assertEquals(window, {
    startDate: backfillFloor,
    endDate: today,
  });
});

Deno.test("computeSyncWindow: DB caught up within `days` still fetches the trailing window, not latestDate", () => {
  const today = new Date("2026-09-12T00:00:00Z");
  const backfillFloor = new Date("2023-12-01T00:00:00Z");
  const latestDate = new Date("2026-09-10T00:00:00Z"); // 2 days ago, within the 7-day window

  const window = computeSyncWindow(latestDate, today, 7, backfillFloor);

  assertEquals(window, {
    startDate: new Date("2026-09-05T00:00:00Z"),
    endDate: today,
  });
});
