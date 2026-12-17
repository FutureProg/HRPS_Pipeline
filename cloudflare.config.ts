import { bindings, defineConfig, triggers } from "cf/config";
import * as entrypoint from "./src/worker.ts" with { type: "cf-worker" };
import { DAILY_SYNC_SCHEDULE } from "./src/constants.ts";

// The Hyperdrive config `hd-hrps-data-sync` holds the database's CA and a writer user. Its ID
// comes from the environment so no account-specific value is committed: set HYPERDRIVE_ID in the
// shell or build variables that run `cf deploy`. The placeholder keeps `vp check`, tests and
// `cf build` working, because they load this file. It is not a valid ID, so a deploy with it
// fails instead of binding the wrong database.
const hyperdriveId = process.env.HYPERDRIVE_ID ?? "HYPERDRIVE_ID-not-set";

export default defineConfig({
  worker: {
    name: "hrps-pipeline",
    entrypoint,
    compatibilityDate: "2026-02-24",
    compatibilityFlags: ["nodejs_compat"],
    triggers: [triggers.scheduled({ schedule: DAILY_SYNC_SCHEDULE })],
    // Workers Logs and real-time Issues. Cloudflare turns them off for any version deployed
    // without them, so they have to be declared here.
    observability: {
      logs: { enabled: true, invocationLogs: true, persist: true },
      issues: { enabled: true },
      // Effect spans (see src/sync_job.ts) are recorded in each invocation's trace. Stored traces
      // count toward Observability billing.
      traces: { enabled: true },
    },
    env: {
      HYPERDRIVE: bindings.hyperdrive({ id: hyperdriveId }),
    },
  },
});
