import { Cause, Context, Effect } from "effect";
import type { DateRange } from "./date_range.ts";
import { describeError } from "./describe_error.ts";
import {
  type ArcgisPage,
  fetchAllFeatures,
  fetchWithRetry,
  PageBudgetExhausted,
} from "./arcgis_fetch.ts";
import { DatabaseError, FeatureShapeError, reportedError, type SyncError } from "./sync_errors.ts";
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

export interface SyncDepsShape {
  /** Makes one attempt at one ArcGIS page (one subrequest). `signal` aborts on timeout. */
  fetchPage: (range: DateRange, offset: number, signal: AbortSignal) => Promise<ArcgisPage>;
  upsert: (rows: HrpsRow[], runStart: Date) => Promise<void>;
  getLatestDate: () => Promise<Date | null>;
  log: Logger;
  now: () => Date;
}

/**
 * What a sync needs from the outside: ArcGIS, the database, a logger and a clock. A service, so a
 * sync's type says it needs one and each run (or test) provides its own.
 */
export class SyncDeps extends Context.Service<SyncDeps, SyncDepsShape>()("hrps/SyncDeps") {}

export interface SyncResult {
  count: number;
  /** ArcGIS requests made, retries included. Each one is a subrequest. */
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
 * newest records stored would leave a hole nothing would refill. When the request budget (the
 * Workers subrequest limit) runs out the run stops cleanly with `truncated: true`, and the next
 * run, or a follow-up admin call from `completedThrough`, carries on.
 */
export function runSlicedSync(
  source: string,
  range: DateRange,
  runStart: Date,
): Effect.Effect<SyncResult, SyncError, SyncDeps> {
  return Effect.gen(function* () {
    const deps = yield* SyncDeps;
    const startedAt = deps.now().getTime();
    deps.log("sync.start", { source, ...range });

    let pages = 0;
    let count = 0;
    let completedThrough: Date | null = null;
    let truncated = false;
    const skippedRecords: { globalId: string; objectId: unknown; caseNo: unknown }[] = [];

    const fetchPage = (slice: DateRange, offset: number) =>
      fetchWithRetry(
        (signal) => {
          // A hard cap, not an estimate, counted per attempt: neither an unexpectedly large
          // slice nor a run of retries may push the run past the subrequest limit.
          if (pages >= SUBREQUEST_BUDGET) throw new PageBudgetExhausted();
          pages += 1;
          return deps.fetchPage(slice, offset, signal);
        },
        (error, attempt) =>
          deps.log(
            "arcgis.attempt_failed",
            { source, ...slice, offset, attempt, error: describeError(error).message },
            "warn",
          ),
      ).pipe(Effect.withSpan("arcgis.page", { attributes: { "arcgis.offset": offset } }));

    /** Turns raw features into rows, setting aside records with bad coordinates. */
    const validate = (attributes: Record<string, unknown>[]) =>
      Effect.gen(function* () {
        const rows: HrpsRow[] = [];
        let skipped = 0;
        for (const feature of attributes) {
          try {
            rows.push(mapFeatureToRow(feature));
          } catch (error) {
            // Only a bad coordinate is skipped. Any other mismatch means the service changed
            // shape, and that must fail the run.
            if (!(error instanceof InvalidCoordinatesError)) {
              return yield* new FeatureShapeError({ cause: error });
            }
            skipped += 1;
            skippedRecords.push({
              globalId: error.globalId,
              objectId: feature.OBJECTID,
              caseNo: feature.CASE_NO,
            });
          }
        }
        yield* Effect.annotateCurrentSpan({ "rows.valid": rows.length, "rows.skipped": skipped });
        return rows;
      }).pipe(Effect.withSpan("hrps.validate"));

    const syncSlices = Effect.gen(function* () {
      for (const slice of sliceRange(range, SLICE_DAYS)) {
        if (pages + SLICE_MAX_PAGES > SUBREQUEST_BUDGET) {
          truncated = true;
          break;
        }

        const attributes = yield* fetchAllFeatures((offset) => fetchPage(slice, offset)).pipe(
          Effect.withSpan("hrps.fetch", {
            attributes: {
              "slice.start": slice.startDate.toISOString().slice(0, 10),
              "slice.end": slice.endDate.toISOString().slice(0, 10),
            },
          }),
          Effect.catchTag("PageBudgetExhausted", () => Effect.succeed(null)),
        );
        if (attributes === null) {
          // Drop the partly fetched slice: only fully fetched slices are stored, so the newest
          // stored date never moves past a gap.
          truncated = true;
          break;
        }

        const rows = yield* validate(attributes);
        yield* Effect.tryPromise({
          try: () => deps.upsert(rows, runStart),
          catch: (cause) => new DatabaseError({ cause }),
        }).pipe(Effect.withSpan("hrps.upsert", { attributes: { "db.row_count": rows.length } }));
        count += rows.length;
        completedThrough = slice.endDate;
      }
    });

    const report = (): SyncResult => {
      const result: SyncResult = {
        count,
        pages,
        ...range,
        completedThrough,
        truncated,
        skipped: skippedRecords.length,
      };
      if (skippedRecords.length > 0) {
        // An error-level log so Cloudflare Issues picks it up. The ids let someone find the
        // records in ArcGIS and fix them at the source; the sync will store them once their
        // coordinates are valid, as long as they are still inside a later run's window.
        deps.log(
          "sync.records_skipped",
          {
            source,
            ...range,
            skipped: skippedRecords.length,
            records: skippedRecords.slice(0, 20),
          },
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
    };

    return yield* syncSlices.pipe(
      // `tapCause`, not `tapError`: a record of the wrong shape surfaces as a defect.
      Effect.tapCause((cause) =>
        Effect.sync(() => {
          const error = reportedError(Cause.squash(cause));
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
        }),
      ),
      Effect.map(report),
      // Outermost, so the other spans of a run sit under one parent.
      Effect.withSpan("hrps.sync", { attributes: { "sync.source": source } }),
    );
  });
}

/** The routine sync: works out its own window from the newest stored date. */
export function runScheduledSync(source: string): Effect.Effect<SyncResult, SyncError, SyncDeps> {
  return Effect.gen(function* () {
    const deps = yield* SyncDeps;
    const runStart = deps.now();
    const latestDate = yield* Effect.tryPromise({
      try: () => deps.getLatestDate(),
      catch: (cause) => new DatabaseError({ cause }),
    });
    const window = computeSyncWindow(latestDate, runStart, DEFAULT_LOOKBACK_DAYS, BACKFILL_FLOOR);
    // ArcGIS reads `between ... and timestamp 'D'` as D at 00:00, so a window ending today would
    // leave out everything that happened today. End it at tomorrow's date to take in all of today.
    const range = { ...window, endDate: new Date(window.endDate.getTime() + MS_PER_DAY) };
    return yield* runSlicedSync(source, range, runStart);
  });
}

/** An admin override: an explicit range, clamped to the backfill floor. */
export function runOverrideSync(
  source: string,
  requested: DateRange,
): Effect.Effect<SyncResult, SyncError, SyncDeps> {
  return Effect.gen(function* () {
    const deps = yield* SyncDeps;
    const runStart = deps.now();
    const range = clampStartToFloor(requested, BACKFILL_FLOOR);
    return yield* runSlicedSync(source, range, runStart);
  });
}
