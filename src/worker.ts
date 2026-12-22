import * as Sentry from "@sentry/cloudflare";
import { CloudflareTracer } from "@effect/platform-cloudflare";
import { Effect } from "effect";
import { CRON_NAME, DAILY_SYNC_SCHEDULE } from "./constants.ts";
import { isAuthorized, parseOverrideParams } from "./http_handler_helpers.ts";
import { describeError } from "./describe_error.ts";
import { log } from "./log.ts";
import { runOverrideSync, runScheduledSync, type SyncDeps, type SyncResult } from "./sync_job.ts";
import { reportedError, type SyncError } from "./sync_errors.ts";
import { syncDepsLive } from "./sync_deps_live.ts";

export interface Env {
  HYPERDRIVE: { connectionString: string };
  /** Bearer token for the admin endpoint. Set as a secret after the first deploy. */
  PIPELINE_ADMIN_SECRET?: string;
  SENTRY_DSN?: string;
  SENTRY_ENVIRONMENT?: string;
}

/**
 * Runs a sync with the real dependencies, its Effect spans recorded in Cloudflare's trace for this
 * invocation. Both layers are built per run, never held in a module-level runtime: the database
 * connection and a Cloudflare span each belong to the invocation that created them.
 */
function runSync(
  program: Effect.Effect<SyncResult, SyncError, SyncDeps>,
  env: Env,
): Promise<SyncResult> {
  return Effect.runPromise(
    program.pipe(
      // A failure leaves as the error behind it, so the invocation, Sentry and the admin 500 see
      // the same error (and Postgres reason) as before the sync had typed errors.
      Effect.mapError(reportedError),
      Effect.provide(syncDepsLive(env.HYPERDRIVE.connectionString)),
      Effect.provide(CloudflareTracer.layer),
    ),
  );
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
          runSync(runScheduledSync("cron"), env),
        ),
      { schedule: { type: "crontab", value: DAILY_SYNC_SCHEDULE } },
    );
  },

  async fetch(request, env) {
    const url = new URL(request.url);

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
      return await adminResponse(() => runSync(runScheduledSync("http:default"), env));
    }

    if (Number.isNaN(override.startDate.getTime()) || Number.isNaN(override.endDate.getTime())) {
      return new Response("start_date and end_date must be YYYY-MM-DD", {
        status: 400,
      });
    }
    return await adminResponse(() => runSync(runOverrideSync("http:override", override), env));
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
