export interface SyncWindow {
  startDate: Date;
  endDate: Date;
}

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
): SyncWindow {
  const isCaughtUp = latestDate === null ||
    daysBetween(latestDate, today) <= days;
  let startDate = isCaughtUp ? subtractDays(today, days) : latestDate;

  if (!isCaughtUp && daysBetween(startDate, today) >= 365) {
    startDate = subtractDays(today, 364);
  }

  if (!isCaughtUp && startDate < backfillFloor) {
    startDate = backfillFloor;
  }

  return { startDate, endDate: today };
}
