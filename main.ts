import "./src/monitor.ts";
import * as Sentry from "@sentry/deno";
import { computeSyncWindow } from "./src/sync_window.ts";
import { buildArcgisQueryParams } from "./src/arcgis_query.ts";
import { type ArcgisPage, fetchAllFeatures } from "./src/arcgis_fetch.ts";
import { mapFeatureToRow } from "./src/map_feature.ts";
import {
  isAuthorized,
  parseOverrideParams,
} from "./src/http_handler_helpers.ts";
import { createDb, getLatestDate, upsertRows } from "./src/db/client.ts";
import { clampStartToFloor } from "./src/date_range.ts";
import { shouldRunScheduledSync } from "./src/cron_gate.ts";
import { captureAndRethrow } from "./src/capture_errors.ts";

const ARCGIS_BASE_URL =
  "https://services2.arcgis.com/o1LYr96CpFkfsDJS/arcgis/rest/services/Crime_Map/FeatureServer/0/query";
const DEFAULT_LOOKBACK_DAYS = 7;
const BACKFILL_FLOOR = new Date("2023-12-01T00:00:00.000Z");
const CRON_NAME = "hrps-daily-sync";
const CRON_SCHEDULE = "0 18 * * *";

const db = createDb(requiredEnv("DATABASE_URL"));

function requiredEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}

type LogLevel = "info" | "warn" | "error";

function log(
  event: string,
  fields: Record<string, unknown> = {},
  level: LogLevel = "info",
) {
  console.log(JSON.stringify({
    event,
    timestamp: new Date().toISOString(),
    ...fields,
  }));

  // Sentry log attributes must be string | number | boolean.
  const attributes: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value instanceof Date) attributes[key] = value.toISOString();
    else if (
      typeof value === "string" || typeof value === "number" ||
      typeof value === "boolean"
    ) {
      attributes[key] = value;
    } else if (value !== undefined && value !== null) {
      attributes[key] = String(value);
    }
  }
  Sentry.logger[level](event, attributes);
}

async function fetchPage(
  startDate: Date,
  endDate: Date,
  offset: number,
): Promise<ArcgisPage> {
  const params = buildArcgisQueryParams(startDate, endDate, offset);
  const url = `${ARCGIS_BASE_URL}?${new URLSearchParams(params)}`;
  return await Sentry.startSpan(
    {
      name: "GET Crime_Map features",
      op: "http.client",
      attributes: { "arcgis.offset": offset },
    },
    async () => {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(
          `ArcGIS request failed: ${response.status} ${response.statusText}`,
        );
      }
      return await response.json();
    },
  );
}

async function runSync(
  source: string,
  startDate: Date,
  endDate: Date,
  runStart: Date,
): Promise<number> {
  const startedAt = performance.now();
  log("sync.start", { source, startDate, endDate });

  try {
    const attributes = await fetchAllFeatures(
      (offset) => fetchPage(startDate, endDate, offset),
      (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    );
    const rows = attributes.map(mapFeatureToRow);
    await Sentry.startSpan(
      {
        name: "upsert crime rows",
        op: "db.query",
        attributes: { "db.row_count": rows.length },
      },
      () => upsertRows(db, rows, runStart),
    );

    log("sync.complete", {
      source,
      startDate,
      endDate,
      count: rows.length,
      durationMs: Math.round(performance.now() - startedAt),
    });
    return rows.length;
  } catch (error) {
    log("sync.error", {
      source,
      startDate,
      endDate,
      durationMs: Math.round(performance.now() - startedAt),
      error: error instanceof Error ? error.message : String(error),
    }, "error");
    throw error;
  }
}

async function runScheduledSync(source: string): Promise<{
  count: number;
  startDate: Date;
  endDate: Date;
}> {
  const runStart = new Date();
  const latestDate = await getLatestDate(db);
  const { startDate, endDate } = computeSyncWindow(
    latestDate,
    runStart,
    DEFAULT_LOOKBACK_DAYS,
    BACKFILL_FLOOR,
  );
  const count = await runSync(source, startDate, endDate, runStart);
  return { count, startDate, endDate };
}

Deno.cron(CRON_NAME, CRON_SCHEDULE, async () => {
  // Only the production timeline should run the schedule automatically —
  // preview/branch deploys share the cron trigger but shouldn't sync on it.
  // Local dev has no DENO_TIMELINE either, so this also skips locally; use
  // the HTTP endpoint to trigger a sync manually on any of those.
  if (!shouldRunScheduledSync(Deno.env.get("DENO_TIMELINE"))) {
    log("cron.skipped", { reason: "not production" });
    return;
  }

  // Deno.cron swallows handler errors, so they're reported explicitly.
  // withMonitor sends Sentry Crons check-ins, which also alerts on a run
  // that never starts.
  await captureAndRethrow(Sentry, () =>
    Sentry.withMonitor(
      CRON_NAME,
      () =>
        Sentry.startSpan(
          { name: CRON_NAME, op: "task" },
          () => runScheduledSync("cron"),
        ),
      { schedule: { type: "crontab", value: CRON_SCHEDULE } },
    ));
});

Deno.serve((request) => {
  const url = new URL(request.url);

  // Deno's Sentry SDK doesn't auto-instrument Deno.serve, so the request
  // boundary is wrapped manually to get an http.server trace at all, and
  // handler errors are reported explicitly for the same reason.
  return captureAndRethrow(Sentry, () =>
    Sentry.startSpan(
      { name: `${request.method} ${url.pathname}`, op: "http.server" },
      async (span) => {
        if (!isAuthorized(request, requiredEnv("PIPELINE_ADMIN_SECRET"))) {
          log(
            "auth.rejected",
            { method: request.method, path: url.pathname },
            "warn",
          );
          Sentry.setHttpStatus(span, 401);
          return new Response("Unauthorized", { status: 401 });
        }

        const override = parseOverrideParams(url);

        if (!override) {
          const { count, startDate, endDate } = await runScheduledSync(
            "http:default",
          );
          Sentry.setHttpStatus(span, 200);
          return Response.json({ synced: count, startDate, endDate });
        }

        const runStart = new Date();
        const { startDate, endDate } = clampStartToFloor(
          override,
          BACKFILL_FLOOR,
        );
        const count = await runSync(
          "http:override",
          startDate,
          endDate,
          runStart,
        );

        Sentry.setHttpStatus(span, 200);
        return Response.json({ synced: count, startDate, endDate });
      },
    ));
});
