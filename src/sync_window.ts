import { clampStartToFloor, type DateRange } from "./date_range.ts";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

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
  const isCaughtUp = latestDate === null ||
    daysBetween(latestDate, today) <= days;

  if (isCaughtUp) {
    return clampStartToFloor(
      { startDate: subtractDays(today, days), endDate: today },
      backfillFloor,
    );
  }

  const startDate = daysBetween(latestDate, today) >= 365
    ? subtractDays(today, 364)
    : latestDate;

  return clampStartToFloor({ startDate, endDate: today }, backfillFloor);
}
