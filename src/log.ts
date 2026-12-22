import type { LogLevel } from "./sync_job.ts";

/**
 * One JSON line per event for Workers Logs. The console method carries the level: Workers Issues
 * opens an issue for `console.error`, so a handled failure must go through it to be reported.
 */
export function log(
  event: string,
  fields: Record<string, unknown> = {},
  level: LogLevel = "info",
): void {
  const write = level === "error" ? console.error : level === "warn" ? console.warn : console.log;
  write(
    JSON.stringify({
      event,
      level,
      timestamp: new Date().toISOString(),
      ...fields,
    }),
  );
}
