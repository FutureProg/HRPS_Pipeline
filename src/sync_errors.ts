import { Data, Effect } from "effect";
import type { ArcgisError } from "./arcgis_fetch.ts";

/** A database call failed. `cause` is the driver's error, with the Postgres reason inside. */
export class DatabaseError extends Data.TaggedError("DatabaseError")<{ cause: unknown }> {}

/** A record is not the shape the service promised: it changed, and the run must fail. */
export class FeatureShapeError extends Data.TaggedError("FeatureShapeError")<{ cause: unknown }> {}

/** Everything a sync can fail with. A bad coordinate is not one: that record is skipped. */
export type SyncError = ArcgisError | DatabaseError | FeatureShapeError;

/**
 * The error to log and report. The two wrappers above only add a tag, so they are looked through:
 * `describeError` shows the same name, message and Postgres fields it did before they existed.
 */
export function reportedError(error: unknown): unknown {
  return error instanceof DatabaseError || error instanceof FeatureShapeError ? error.cause : error;
}

/** Runs a database call, failing with a `DatabaseError` when it rejects. */
export const fromDatabase = <A>(call: () => Promise<A>): Effect.Effect<A, DatabaseError> =>
  Effect.tryPromise({ try: call, catch: (cause) => new DatabaseError({ cause }) });
