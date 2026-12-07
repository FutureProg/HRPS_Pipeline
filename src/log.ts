import * as Sentry from "@sentry/cloudflare";
import type { LogLevel } from "./sync_job.ts";

/**
 * One JSON line per event for Workers Logs, mirrored to Sentry logs. Sentry log attributes must
 * be string, number or boolean.
 */
export function log(
  event: string,
  fields: Record<string, unknown> = {},
  level: LogLevel = "info",
): void {
  console.log(
    JSON.stringify({
      event,
      level,
      timestamp: new Date().toISOString(),
      ...fields,
    }),
  );

  const attributes: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value instanceof Date) attributes[key] = value.toISOString();
    else if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      attributes[key] = value;
    } else if (value !== undefined && value !== null) {
      attributes[key] = JSON.stringify(value);
    }
  }
  Sentry.logger[level](event, attributes);
}
