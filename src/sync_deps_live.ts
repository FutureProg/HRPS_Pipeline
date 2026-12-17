import * as Sentry from "@sentry/cloudflare";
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
        Effect.sync(() => createDb(connectionString, { ssl: false, max: 5, fetchTypes: false })),
        (db) => Effect.promise(() => db.$client.end()),
      );
      return {
        fetchPage: (range, offset, signal) => {
          const params = buildArcgisQueryParams(range.startDate, range.endDate, offset);
          const url = `${ARCGIS_BASE_URL}?${new URLSearchParams(params).toString()}`;
          return Sentry.startSpan(
            {
              name: "GET Crime_Map features",
              op: "http.client",
              attributes: { "arcgis.offset": offset },
            },
            () => requestPage(url, signal),
          );
        },
        upsert: (rows, runStart) =>
          Sentry.startSpan(
            {
              name: "upsert crime rows",
              op: "db.query",
              attributes: { "db.row_count": rows.length },
            },
            () => upsertRows(db, rows, runStart),
          ),
        getLatestDate: () => getLatestDate(db),
        log,
        now: () => new Date(),
      };
    }),
  );
