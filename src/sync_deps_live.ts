import { Effect, Layer } from "effect";
import { requestPage } from "./arcgis_fetch.ts";
import { buildArcgisQueryParams } from "./arcgis_query.ts";
import { ARCGIS_BASE_URL } from "./constants.ts";
import { createDb, getLatestDate, upsertRows } from "./db/client.ts";
import { log } from "./log.ts";
import { SyncDeps } from "./sync_job.ts";

/**
 * The real ArcGIS, database, logger and clock. Building the layer opens the database connection
 * and dropping it closes the connection, whether the run finished, failed or was interrupted. Build
 * one per invocation: the Hyperdrive connection belongs to the invocation that opened it.
 */
export const syncDepsLive = (connectionString: string): Layer.Layer<SyncDeps> =>
  Layer.effect(
    SyncDeps,
    Effect.gen(function* () {
      // Hyperdrive holds the database CA and does the verified TLS hop, so the client itself
      // connects without TLS.
      const db = yield* Effect.acquireRelease(
        Effect.sync(() => createDb(connectionString, { ssl: false, max: 5, fetch_types: false })),
        (db) => Effect.promise(() => db.$client.end()),
      );
      return {
        fetchPage: (range, offset, signal) => {
          const params = buildArcgisQueryParams(range.startDate, range.endDate, offset);
          const url = `${ARCGIS_BASE_URL}?${new URLSearchParams(params).toString()}`;
          return requestPage(url, signal);
        },
        upsert: (rows, runStart) => upsertRows(db, rows, runStart),
        getLatestDate: () => getLatestDate(db),
        log,
        now: () => new Date(),
      };
    }),
  );
