// Preview/branch deploys share the same cron trigger as production, so the
// schedule must gate itself on the timeline. Local dev has no DENO_TIMELINE
// either, so the daily sync only ever fires automatically in production —
// everywhere else, trigger a sync manually via the HTTP endpoint.
export function shouldRunScheduledSync(timeline: string | undefined): boolean {
  return timeline === "production";
}
