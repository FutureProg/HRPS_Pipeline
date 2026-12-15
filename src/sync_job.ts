import type { DateRange } from "./date_range.ts";
import { describeError } from "./describe_error.ts";
import { type ArcgisPage, fetchAllFeatures } from "./arcgis_fetch.ts";
import { InvalidCoordinatesError, mapFeatureToRow, type HrpsRow } from "./map_feature.ts";
import { sliceRange } from "./slices.ts";
import { computeSyncWindow } from "./sync_window.ts";
import { clampStartToFloor } from "./date_range.ts";

const MS_PER_DAY = 24 * 60 * 60 * 1000;
import {
  BACKFILL_FLOOR,
  DEFAULT_LOOKBACK_DAYS,
  SLICE_DAYS,
  SLICE_MAX_PAGES,
  SUBREQUEST_BUDGET,
} from "./constants.ts";

export type LogLevel = "info" | "warn" | "error";
export type Logger = (event: string, fields?: Record<string, unknown>, level?: LogLevel) => void;

/** Thrown inside a slice when fetching its next page would pass the per-run page budget. */
class PageBudgetExhausted extends Error {}

export interface SyncDeps {
  /** Fetches one ArcGIS page (one subrequest). */
  fetchPage: (range: DateRange, offset: number) => Promise<ArcgisPage>;
  upsert: (rows: HrpsRow[], runStart: Date) => Promise<void>;
  getLatestDate: () => Promise<Date | null>;
  sleep: (ms: number) => Promise<void>;
  log: Logger;
  now: () => Date;
}

export interface SyncResult {
  count: number;
  pages: number;
  startDate: Date;
  endDate: Date;
  /** The end of the last slice that was fully fetched and stored. */
  completedThrough: Date | null;
  /** True when the page budget ran out before the whole range was covered. */
  truncated: boolean;
  /** Records left out because a coordinate was empty or not a number. */
  skipped: number;
}

/**
 * Syncs a date range slice by slice, oldest first. Each slice is stored before the next one
 * starts, so the newest stored date only ever moves forward over a gap-free stretch. That matters
 * because the next run's window starts from the newest stored date: stopping early with the
 * newest records stored would leave a hole nothing would refill. When the page budget (the
 * Workers subrequest limit) runs out the run stops cleanly with `truncated: true`, and the next
 * run, or a follow-up admin call from `completedThrough`, carries on.
 */
export async function runSlicedSync(
  source: string,
  range: DateRange,
  runStart: Date,
  deps: SyncDeps,
): Promise<SyncResult> {
  const startedAt = deps.now().getTime();
  deps.log("sync.start", { source, ...range });

  let pages = 0;
  let count = 0;
  let completedThrough: Date | null = null;
  let truncated = false;
  const skippedRecords: { globalId: string; objectId: unknown; caseNo: unknown }[] = [];

  try {
    for (const slice of sliceRange(range, SLICE_DAYS)) {
      if (pages + SLICE_MAX_PAGES > SUBREQUEST_BUDGET) {
        truncated = true;
        break;
      }

      let attributes: Record<string, unknown>[];
      try {
        attributes = await fetchAllFeatures((offset) => {
          // A hard cap, not an estimate: a slice that turns out larger than expected must not
          // push the run past the subrequest limit.
          if (pages >= SUBREQUEST_BUDGET) throw new PageBudgetExhausted();
          pages += 1;
          return deps.fetchPage(slice, offset);
        }, deps.sleep);
      } catch (error) {
        if (error instanceof PageBudgetExhausted) {
          // Drop the partly fetched slice: only fully fetched slices are stored, so the newest
          // stored date never moves past a gap.
          truncated = true;
          break;
        }
        throw error;
      }
      const rows: HrpsRow[] = [];
      for (const feature of attributes) {
        try {
          rows.push(mapFeatureToRow(feature));
        } catch (error) {
          // Only a bad coordinate is skipped. Any other mismatch means the service changed
          // shape, and that must fail the run.
          if (!(error instanceof InvalidCoordinatesError)) throw error;
          skippedRecords.push({
            globalId: error.globalId,
            objectId: feature.OBJECTID,
            caseNo: feature.CASE_NO,
          });
        }
      }
      await deps.upsert(rows, runStart);
      count += rows.length;
      completedThrough = slice.endDate;
    }
  } catch (error) {
    deps.log(
      "sync.error",
      {
        source,
        ...range,
        pages,
        durationMs: deps.now().getTime() - startedAt,
        error: error instanceof Error ? error.message : String(error),
        // The Postgres reason lives in the cause chain, not the message.
        errorDetail: JSON.stringify(describeError(error)),
      },
      "error",
    );
    throw error;
  }

  const result: SyncResult = {
    count,
    pages,
    ...range,
    completedThrough,
    truncated,
    skipped: skippedRecords.length,
  };
  if (skippedRecords.length > 0) {
    // An error-level log so Cloudflare Issues picks it up. The ids let someone find the records
    // in ArcGIS and fix them at the source; the sync will store them once their coordinates
    // are valid, as long as they are still inside a later run's window.
    deps.log(
      "sync.records_skipped",
      { source, ...range, skipped: skippedRecords.length, records: skippedRecords.slice(0, 20) },
      "error",
    );
  }
  deps.log(
    truncated ? "sync.truncated" : "sync.complete",
    {
      source,
      ...range,
      count,
      pages,
      completedThrough,
      durationMs: deps.now().getTime() - startedAt,
    },
    truncated ? "warn" : "info",
  );
  return result;
}

/** The routine sync: works out its own window from the newest stored date. */
export async function runScheduledSync(source: string, deps: SyncDeps): Promise<SyncResult> {
  const runStart = deps.now();
  const latestDate = await deps.getLatestDate();
  const window = computeSyncWindow(latestDate, runStart, DEFAULT_LOOKBACK_DAYS, BACKFILL_FLOOR);
  // ArcGIS reads `between ... and timestamp 'D'` as D at 00:00, so a window ending today would
  // leave out everything that happened today. End it at tomorrow's date to take in all of today.
  const range = { ...window, endDate: new Date(window.endDate.getTime() + MS_PER_DAY) };
  return await runSlicedSync(source, range, runStart, deps);
}

/** An admin override: an explicit range, clamped to the backfill floor. */
export async function runOverrideSync(
  source: string,
  requested: DateRange,
  deps: SyncDeps,
): Promise<SyncResult> {
  const runStart = deps.now();
  const range = clampStartToFloor(requested, BACKFILL_FLOOR);
  return await runSlicedSync(source, range, runStart, deps);
}
