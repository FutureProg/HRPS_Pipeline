export interface DateRange {
  startDate: Date;
  endDate: Date;
}

export function clampStartToFloor(range: DateRange, floor: Date): DateRange {
  return range.startDate < floor ? { ...range, startDate: floor } : range;
}
