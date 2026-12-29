// Splits a date range into smaller slices so each ArcGIS query stays a manageable size.
import { MS_PER_DAY } from "./constants.ts";
import type { DateRange } from "./date_range.ts";

/**
 * Splits a date range into consecutive slices of at most `sliceDays` days, oldest first.
 * Neighbouring slices share their boundary day (the query is inclusive on both ends), so a
 * record sitting on a boundary is never missed; fetching it twice is harmless because the upsert
 * is idempotent.
 */
export function sliceRange(range: DateRange, sliceDays: number): DateRange[] {
  const { startDate, endDate } = range;
  if (endDate < startDate) return [];

  const slices: DateRange[] = [];
  let sliceStart = startDate;
  while (sliceStart < endDate) {
    const next = new Date(sliceStart.getTime() + sliceDays * MS_PER_DAY);
    const sliceEnd = next < endDate ? next : endDate;
    slices.push({ startDate: sliceStart, endDate: sliceEnd });
    sliceStart = sliceEnd;
  }
  // A zero-length range (start equals end) still needs one query.
  return slices.length === 0 ? [{ startDate, endDate }] : slices;
}
