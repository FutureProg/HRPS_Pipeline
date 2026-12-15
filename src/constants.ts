// Shared settings for the Cloudflare Worker. main.ts (Deno) still has its own copies of the
// first four until the Deno entry is retired at cutover; keep them in step until then.
export const ARCGIS_BASE_URL =
  "https://services2.arcgis.com/o1LYr96CpFkfsDJS/arcgis/rest/services/Crime_Map/FeatureServer/0/query";
export const DEFAULT_LOOKBACK_DAYS = 7;
export const BACKFILL_FLOOR = new Date("2023-12-01T00:00:00.000Z");
export const CRON_NAME = "hrps-daily-sync";
export const DAILY_SYNC_SCHEDULE = "0 18 * * *";

// The Workers Free plan allows 50 subrequests per invocation. Each ArcGIS page is one, and the
// database connection through Hyperdrive may count too, so leave room. A slice is only started if
// it could still finish inside the budget.
export const SUBREQUEST_BUDGET = 44;
export const SLICE_DAYS = 30;
// Most pages one slice should ever need (a 30-day slice is normally 2 to 4 pages of 100).
export const SLICE_MAX_PAGES = 8;

// The database the Hyperdrive config must point at. The health check fails when it does not.
export const EXPECTED_DATABASE = "safe_streets_halton";
