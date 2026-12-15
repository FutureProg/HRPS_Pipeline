import * as Sentry from "@sentry/cloudflare";
import { createDb } from "./db/client.ts";
import { getLatestDate, upsertRows } from "./db/client.ts";
import { buildArcgisQueryParams } from "./arcgis_query.ts";
import { ARCGIS_BASE_URL, CRON_NAME, DAILY_SYNC_SCHEDULE, EXPECTED_DATABASE } from "./constants.ts";
import { runHealthChecks } from "./health.ts";
import { isAuthorized, parseOverrideParams } from "./http_handler_helpers.ts";
import { describeError } from "./describe_error.ts";
import { log } from "./log.ts";
import { runOverrideSync, runScheduledSync, type SyncDeps, type SyncResult } from "./sync_job.ts";

export interface Env {
  HYPERDRIVE: { connectionString: string };
  /** Bearer token for the admin endpoint. Set as a secret after the first deploy. */
  PIPELINE_ADMIN_SECRET?: string;
  /** Bearer token for GET /health, which can only run the read-and-rollback checks. */
  HEALTH_TOKEN?: string;
  SENTRY_DSN?: string;
  SENTRY_ENVIRONMENT?: string;
}

/** Wires the sync to a real database and ArcGIS, then runs `job` and closes the connection. */
async function withDeps<T>(env: Env, job: (deps: SyncDeps) => Promise<T>): Promise<T> {
  // Hyperdrive holds the database CA and does the verified TLS hop, so the client itself
  // connects without TLS.
  const db = createDb(env.HYPERDRIVE.connectionString, {
    ssl: false,
    max: 5,
    fetchTypes: false,
  });
  try {
    return await job({
      fetchPage: (range, offset) => {
        const params = buildArcgisQueryParams(range.startDate, range.endDate, offset);
        const url = `${ARCGIS_BASE_URL}?${new URLSearchParams(params).toString()}`;
        return Sentry.startSpan(
          {
            name: "GET Crime_Map features",
            op: "http.client",
            attributes: { "arcgis.offset": offset },
          },
          async () => {
            const response = await fetch(url);
            if (!response.ok) {
              throw new Error(`ArcGIS request failed: ${response.status} ${response.statusText}`);
            }
            return await response.json();
          },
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
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      log,
      now: () => new Date(),
    });
  } finally {
    await db.$client.end();
  }
}

const dateOnly = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;

function summarize(result: SyncResult) {
  // Dates are YYYY-MM-DD so a value can be passed straight back as start_date.
  return {
    synced: result.count,
    pages: result.pages,
    startDate: dateOnly(result.startDate),
    endDate: dateOnly(result.endDate),
    completedThrough: dateOnly(result.completedThrough),
    // When true, call again with start_date set to completedThrough to carry on.
    truncated: result.truncated,
  };
}

/**
 * Runs an admin sync and answers with its summary. On failure the run has already logged
 * `sync.error` (which Workers Issues picks up), so the caller gets a 500 with the error chain,
 * including the Postgres reason, instead of Cloudflare's blank error page. Only reachable with
 * the admin token.
 */
async function adminResponse(run: () => Promise<SyncResult>): Promise<Response> {
  try {
    return Response.json(summarize(await run()));
  } catch (error) {
    return Response.json({ error: describeError(error) }, { status: 500 });
  }
}

/**
 * GET /health: the database checks, behind their own token. Safe to expose on a Version URL
 * because it needs the token and changes no data (the insert is rolled back).
 */
async function healthResponse(request: Request, env: Env): Promise<Response> {
  if (request.method !== "GET") return new Response("Method not allowed", { status: 405 });
  if (!env.HEALTH_TOKEN) {
    log("health.not_configured", {}, "warn");
    return new Response("Health check is not configured", { status: 503 });
  }
  if (!isAuthorized(request, env.HEALTH_TOKEN)) {
    log("health.rejected", {}, "warn");
    return new Response("Unauthorized", { status: 401 });
  }

  const db = createDb(env.HYPERDRIVE.connectionString, { ssl: false, max: 1, fetchTypes: false });
  try {
    const report = await runHealthChecks(db.$client, EXPECTED_DATABASE);
    if (!report.ok) log("health.failed", { checks: report.checks }, "error");
    return Response.json(report, { status: report.ok ? 200 : 503 });
  } finally {
    await db.$client.end();
  }
}

const handler = {
  // Errors are never swallowed here: a throw fails the invocation, which is what Workers Issues
  // and Sentry's cron monitor report on.
  async scheduled(controller, env) {
    if (controller.cron !== DAILY_SYNC_SCHEDULE) {
      throw new Error(`No job is registered for cron "${controller.cron}"`);
    }
    await Sentry.withMonitor(
      CRON_NAME,
      () =>
        Sentry.startSpan({ name: CRON_NAME, op: "task" }, () =>
          withDeps(env, (deps) => runScheduledSync("cron", deps)),
        ),
      { schedule: { type: "crontab", value: DAILY_SYNC_SCHEDULE } },
    );
  },

  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/health") return await healthResponse(request, env);

    // With no secret configured nothing can authenticate: refuse rather than compare the header
    // with the string "Bearer undefined".
    if (!env.PIPELINE_ADMIN_SECRET) {
      log("auth.not_configured", { path: url.pathname }, "warn");
      return new Response("Admin endpoint is not configured", { status: 503 });
    }
    if (!isAuthorized(request, env.PIPELINE_ADMIN_SECRET)) {
      log("auth.rejected", { method: request.method, path: url.pathname }, "warn");
      return new Response("Unauthorized", { status: 401 });
    }

    const override = parseOverrideParams(url);
    if (!override) {
      return await adminResponse(() =>
        withDeps(env, (deps) => runScheduledSync("http:default", deps)),
      );
    }

    if (Number.isNaN(override.startDate.getTime()) || Number.isNaN(override.endDate.getTime())) {
      return new Response("start_date and end_date must be YYYY-MM-DD", {
        status: 400,
      });
    }
    return await adminResponse(() =>
      withDeps(env, (deps) => runOverrideSync("http:override", override, deps)),
    );
  },
} satisfies ExportedHandler<Env>;

export default Sentry.withSentry(
  (env: Env) => ({
    dsn: env.SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT ?? "production",
    enableLogs: true,
    // A daily cron plus occasional admin calls, so tracing everything costs nothing extra.
    tracesSampleRate: 1.0,
  }),
  handler,
);
