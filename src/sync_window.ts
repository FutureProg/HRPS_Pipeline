import { MS_PER_DAY } from "./constants.ts";
import { clampStartToFloor, type DateRange } from "./date_range.ts";

function subtractDays(date: Date, days: number): Date {
  return new Date(date.getTime() - days * MS_PER_DAY);
}

function daysBetween(from: Date, to: Date): number {
  return (to.getTime() - from.getTime()) / MS_PER_DAY;
}

export function computeSyncWindow(
  latestDate: Date | null,
  today: Date,
  days: number,
  backfillFloor: Date,
): DateRange {
  const isCaughtUp = latestDate === null || daysBetween(latestDate, today) <= days;

  if (isCaughtUp) {
    return clampStartToFloor(
      { startDate: subtractDays(today, days), endDate: today },
      backfillFloor,
    );
  }

  // HRPS only serves the last 365 days, so a start further back simply returns what exists.
  return clampStartToFloor({ startDate: latestDate, endDate: today }, backfillFloor);
}
