import * as Sentry from "@sentry/deno";

function resolveEnvironment(): string {
  const timeline = Deno.env.get("DENO_TIMELINE");
  if (!timeline) return "development";
  if (timeline === "production") return "production";
  return "preview";
}

// Tag every event with the Deno Deploy build/deployment/timeline so an issue
// or log can be traced back to the exact revision and branch that produced
// it, even though `environment` itself only buckets into production/preview.
const deployTags: Record<string, string> = {};
const buildId = Deno.env.get("DENO_DEPLOY_BUILD_ID");
const deploymentId = Deno.env.get("DENO_DEPLOYMENT_ID");
const timeline = Deno.env.get("DENO_TIMELINE");
if (buildId) deployTags["deno_deploy.build_id"] = buildId;
if (deploymentId) deployTags["deno_deploy.deployment_id"] = deploymentId;
if (timeline) deployTags["deno_deploy.timeline"] = timeline;

Sentry.init({
  dsn: Deno.env.get("SENTRY_DSN"),
  environment: resolveEnvironment(),
  enableLogs: true,
  // This pipeline only handles a daily cron run plus occasional manual
  // admin-triggered requests, so tracing everything costs nothing extra —
  // no need to sample down.
  tracesSampleRate: 1.0,
  initialScope: (scope) => {
    scope.setTags(deployTags);
    return scope;
  },
});

// Tags cover errors and traces; logs need the same values as scope attributes.
Sentry.getGlobalScope().setAttributes(deployTags);
