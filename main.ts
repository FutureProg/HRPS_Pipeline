import { computeSyncWindow } from "./src/sync_window.ts";
import { buildArcgisQueryParams } from "./src/arcgis_query.ts";
import { type ArcgisPage, fetchAllFeatures } from "./src/arcgis_fetch.ts";
import { mapFeatureToRow } from "./src/map_feature.ts";
import {
  isAuthorized,
  parseOverrideParams,
} from "./src/http_handler_helpers.ts";
import { createDb, getLatestDate, upsertRows } from "./src/db/client.ts";
import { clampStartToFloor } from "./src/date_range.ts";

const ARCGIS_BASE_URL =
  "https://services2.arcgis.com/o1LYr96CpFkfsDJS/arcgis/rest/services/Crime_Map/FeatureServer/0/query";
const DEFAULT_LOOKBACK_DAYS = 7;
const BACKFILL_FLOOR = new Date("2023-12-01T00:00:00.000Z");

const db = createDb(requiredEnv("DATABASE_URL"));

function requiredEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}

async function fetchPage(
  startDate: Date,
  endDate: Date,
  offset: number,
): Promise<ArcgisPage> {
  const params = buildArcgisQueryParams(startDate, endDate, offset);
  const url = `${ARCGIS_BASE_URL}?${new URLSearchParams(params)}`;
  const response = await fetch(url);
  return await response.json();
}

async function runSync(startDate: Date, endDate: Date): Promise<number> {
  const attributes = await fetchAllFeatures(
    (offset) => fetchPage(startDate, endDate, offset),
    (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  );
  const rows = attributes.map(mapFeatureToRow);
  await upsertRows(db, rows);
  return rows.length;
}

async function runScheduledSync(): Promise<{
  count: number;
  startDate: Date;
  endDate: Date;
}> {
  const { startDate, endDate } = computeSyncWindow(
    await getLatestDate(db),
    new Date(),
    DEFAULT_LOOKBACK_DAYS,
    BACKFILL_FLOOR,
  );
  const count = await runSync(startDate, endDate);
  return { count, startDate, endDate };
}

// Deno Deploy Cron requires registration at the module top level, before
// Deno.serve() starts. Runs the same routine sync the HTTP handler falls
// back to when called with no override params.
Deno.cron("hrps-weekly-sync", "0 0 * * SUN", async () => {
  const { count, startDate, endDate } = await runScheduledSync();
  console.log(
    `Synced ${count} incidents from ${startDate.toISOString()} to ${endDate.toISOString()}`,
  );
});

Deno.serve(async (request) => {
  const url = new URL(request.url);
  const override = parseOverrideParams(url);

  if (
    override && !isAuthorized(request, requiredEnv("PIPELINE_ADMIN_SECRET"))
  ) {
    return new Response("Unauthorized", { status: 401 });
  }

  if (!override) {
    const { count, startDate, endDate } = await runScheduledSync();
    return Response.json({ synced: count, startDate, endDate });
  }

  const { startDate, endDate } = clampStartToFloor(override, BACKFILL_FLOOR);
  const count = await runSync(startDate, endDate);

  return Response.json({ synced: count, startDate, endDate });
});
