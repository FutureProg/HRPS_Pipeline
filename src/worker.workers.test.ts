import { env, exports } from "cloudflare:workers";
import postgres from "postgres";
import { afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test";
const assertEquals = (actual: unknown, expected: unknown) => expect(actual).toEqual(expected);
import { ARCGIS_BASE_URL, DAILY_SYNC_SCHEDULE } from "./constants.ts";
import { createFakeArcgis, type FakeRecord } from "./testing/fake_arcgis.ts";
// The real migrations, so the table cannot drift from what production has.
import createTable from "../db-migration/migrations/20260915234905_needy_colossus/migration.sql?raw";
import addTimestamps from "../db-migration/migrations/20261014175650_add_inserted_updated_at/migration.sql?raw";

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
    for (const file of [createTable, addTimestamps]) {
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

  describe("GET /health", () => {
    const call = (token?: string) =>
      exports.default.fetch(
        new Request("https://example.com/health", {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        }),
      );

    it("refuses a request without the token", async () => {
      assertEquals((await call()).status, 401);
    });

    it("refuses the admin secret, which is not the health token", async () => {
      assertEquals((await call("test-secret")).status, 401);
    });

    it("reports every check passing through Hyperdrive, and stores nothing", async () => {
      const response = await call("test-health");

      assertEquals(response.status, 200);
      assertEquals(await response.json(), {
        ok: true,
        checks: [
          { name: "connect", ok: true },
          { name: "database", ok: true },
          { name: "table", ok: true },
          { name: "insert", ok: true },
        ],
      });
      assertEquals(await storedIds(), []);
    });
  });
});
