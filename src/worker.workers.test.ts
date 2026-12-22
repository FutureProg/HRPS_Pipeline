import { env, exports } from "cloudflare:workers";
import postgres from "postgres";
import { afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test";
import { ARCGIS_BASE_URL, DAILY_SYNC_SCHEDULE } from "./constants.ts";
import { createFakeArcgis, type FakeRecord } from "./testing/fake_arcgis.ts";

// The real migrations, so the table cannot drift from what production has. Vite picks up every
// migration folder, in name (and so timestamp) order.
const migrations = import.meta.glob<string>("../db-migration/migrations/*/migration.sql", {
  query: "?raw",
  import: "default",
  eager: true,
});

// These run the real Worker entry inside workerd (the Workers runtime), with a real Postgres
// behind the Hyperdrive binding and ArcGIS replaced by the in-process fake.

const ADMIN = { headers: { Authorization: "Bearer test-secret" } };
const DAY = 24 * 60 * 60 * 1000;

function sql() {
  return postgres(env.HYPERDRIVE.connectionString, { ssl: false, max: 1, fetch_types: false });
}

const record = (id: string, date: number): FakeRecord => ({
  GlobalID: id,
  DATE: date,
  DESCRIPTION: "MVC - PI",
  CASE_NO: null,
  LOCATION: "MAIN ST",
  CITY: "BURLINGTON",
  Latitude: "43.5",
  Longitude: "-79.8",
});

function serveFake(records: FakeRecord[]) {
  const fake = createFakeArcgis(records);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith(ARCGIS_BASE_URL)) throw new Error(`unexpected fetch ${url}`);
    return Response.json(fake.handleUrl(url));
  });
}

async function storedIds(): Promise<string[]> {
  const db = sql();
  try {
    const rows = await db`select "globalId" from safe_streets_halton.hrps_data order by 1`;
    return rows.map((row) => row.globalId);
  } finally {
    await db.end();
  }
}

describe("worker in workerd", () => {
  beforeAll(async () => {
    const db = sql();
    await db.unsafe("DROP SCHEMA IF EXISTS safe_streets_halton CASCADE");
    // postgres.js runs one statement per call here, so split the drizzle migration files.
    for (const file of Object.keys(migrations)
      .sort()
      .map((path) => migrations[path])) {
      for (const statement of file.split("--> statement-breakpoint")) {
        await db.unsafe(statement);
      }
    }
    await db.end();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    const db = sql();
    await db.unsafe("TRUNCATE safe_streets_halton.hrps_data");
    await db.end();
  });

  it("syncs a date range through Hyperdrive into Postgres", async () => {
    serveFake([
      record("a", Date.parse("2026-01-10T12:00:00Z")),
      record("b", Date.parse("2026-01-11T12:00:00Z")),
    ]);

    const response = await exports.default.fetch(
      new Request("https://example.com/?start_date=2026-01-09&end_date=2026-01-12", ADMIN),
    );

    expect(await response.json()).toMatchObject({ synced: 2, truncated: false });
    expect(await storedIds()).toEqual(["a", "b"]);
  });

  it("stores the trailing week when the cron fires", async () => {
    const now = Date.now();
    serveFake([record("recent", now - 2 * DAY), record("old", now - 30 * DAY)]);

    const handler = exports.default as unknown as {
      scheduled(controller: ScheduledController): Promise<void>;
    };
    await handler.scheduled({
      cron: DAILY_SYNC_SCHEDULE,
      scheduledTime: now,
      noRetry() {},
    } as ScheduledController);

    // The empty table starts from the trailing 7 days, so the 30-day-old record stays out.
    expect(await storedIds()).toEqual(["recent"]);
  });

  it("is idempotent: syncing the same range twice stores each record once", async () => {
    serveFake([record("a", Date.parse("2026-01-10T12:00:00Z"))]);
    const call = () =>
      exports.default.fetch(
        new Request("https://example.com/?start_date=2026-01-09&end_date=2026-01-12", ADMIN),
      );

    await call();
    await call();

    expect(await storedIds()).toEqual(["a"]);
  });

  // These run on workerd's real timers, so the retry costs about a second.
  it("retries a failed ArcGIS request and then stores the records", async () => {
    const fake = createFakeArcgis([record("a", Date.parse("2026-01-10T12:00:00Z"))]);
    let requests = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      requests += 1;
      if (requests === 1) return new Response("busy", { status: 503 });
      return Response.json(fake.handleUrl(String(input instanceof Request ? input.url : input)));
    });

    const response = await exports.default.fetch(
      new Request("https://example.com/?start_date=2026-01-09&end_date=2026-01-12", ADMIN),
    );

    expect(await response.json()).toMatchObject({ synced: 1, pages: 2 });
    expect(await storedIds()).toEqual(["a"]);
  });

  it("names the ArcGIS cause in the admin endpoint's 500", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json({ error: { code: 400, message: "Cannot perform query." } }),
    );

    const response = await exports.default.fetch(
      new Request("https://example.com/?start_date=2026-01-09&end_date=2026-01-12", ADMIN),
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      error: {
        name: "ArcgisServiceError",
        message: "ArcGIS returned error 400: Cannot perform query.",
      },
    });
  });
});
