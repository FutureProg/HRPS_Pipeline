// Settings for the Cloudflare Worker.
export const ARCGIS_BASE_URL =
  "https://services2.arcgis.com/o1LYr96CpFkfsDJS/arcgis/rest/services/Crime_Map/FeatureServer/0/query";
export const DEFAULT_LOOKBACK_DAYS = 7;
export const BACKFILL_FLOOR = new Date("2023-12-01T00:00:00.000Z");
export const DAILY_SYNC_SCHEDULE = "0 18 * * *";

export const SLICE_DAYS = 30;

export const MS_PER_DAY = 24 * 60 * 60 * 1000;
