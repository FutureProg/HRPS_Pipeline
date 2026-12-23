export interface DateRange {
  startDate: Date;
  endDate: Date;
}

export function clampStartToFloor(range: DateRange, floor: Date): DateRange {
  return range.startDate < floor ? { ...range, startDate: floor } : range;
}

/** A date as YYYY-MM-DD (UTC). */
export function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}
