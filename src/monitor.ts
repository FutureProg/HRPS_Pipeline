import * as Sentry from "npm:@sentry/deno";

function resolveEnvironment(): string {
  const timeline = Deno.env.get("DENO_TIMELINE");
  if (!timeline) return "development";
  return timeline;
}

Sentry.init({
  dsn: Deno.env.get("SENTRY_DSN"),
  environment: resolveEnvironment(),
});