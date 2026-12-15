import { assertEquals } from "@std/assert";
import { afterAll, beforeAll, describe, it } from "@std/testing/bdd";
import postgres from "postgres";
import { runHealthChecks } from "./health.ts";
import { startTestDatabase, type TestDatabase } from "./testing/test_database.ts";

const names = (report: Awaited<ReturnType<typeof runHealthChecks>>) =>
  report.checks.map((check) => `${check.name}:${check.ok ? "ok" : "fail"}`);

describe(
  "runHealthChecks (integration)",
  {
    sanitizeResources: false,
    sanitizeOps: false,
  },
  () => {
    let testDb: TestDatabase;
    let client: postgres.Sql;
    let databaseName: string;

    beforeAll(async () => {
      testDb = await startTestDatabase();
      client = testDb.db.$client;
      [{ name: databaseName }] = await client`select current_database() as name`;
    });
    afterAll(async () => {
      await testDb.stop();
    });

    const rowCount = async () => {
      const [{ count }] =
        await client`select count(*)::int as count from safe_streets_halton.hrps_data`;
      return count as number;
    };

    it("passes on a healthy database and keeps no row", async () => {
      const report = await runHealthChecks(client, databaseName);

      assertEquals(report.ok, true);
      assertEquals(names(report), ["connect:ok", "database:ok", "table:ok", "insert:ok"]);
      assertEquals(await rowCount(), 0);
    });

    it("fails on the wrong database and skips what depends on it", async () => {
      // The failure this check exists for: Hyperdrive pointed at `defaultdb`.
      const report = await runHealthChecks(client, "safe_streets_halton_but_not_this_one");

      assertEquals(report.ok, false);
      assertEquals(names(report), ["connect:ok", "database:fail", "table:fail", "insert:fail"]);
      assertEquals(
        report.checks[1].detail,
        `connected to "${databaseName}" but expected "safe_streets_halton_but_not_this_one"`,
      );
    });

    it("fails when the table is missing", async () => {
      await client`alter table safe_streets_halton.hrps_data rename to hrps_data_moved`;
      try {
        const report = await runHealthChecks(client, databaseName);
        assertEquals(names(report), ["connect:ok", "database:ok", "table:fail", "insert:fail"]);
        assertEquals(report.checks[2].detail, "table safe_streets_halton.hrps_data not found");
      } finally {
        await client`alter table safe_streets_halton.hrps_data_moved rename to hrps_data`;
      }
    });

    it("fails when a column the code expects is missing", async () => {
      await client`alter table safe_streets_halton.hrps_data rename column city to city_moved`;
      try {
        const report = await runHealthChecks(client, databaseName);
        assertEquals(report.checks[2].ok, false);
        assertEquals(report.checks[2].detail, "table is missing columns: city");
      } finally {
        await client`alter table safe_streets_halton.hrps_data rename column city_moved to city`;
      }
    });

    it("fails when inserts are refused, and stores nothing", async () => {
      // Stands in for a database user without write permission.
      await client.unsafe(`
      create function safe_streets_halton.refuse_insert() returns trigger language plpgsql
        as $$ begin raise exception 'inserts are not allowed'; end $$;
      create trigger refuse_insert before insert on safe_streets_halton.hrps_data
        for each row execute function safe_streets_halton.refuse_insert()`);
      try {
        const report = await runHealthChecks(client, databaseName);
        assertEquals(names(report), ["connect:ok", "database:ok", "table:ok", "insert:fail"]);
        assertEquals(report.checks[3].detail, "inserts are not allowed");
        assertEquals(await rowCount(), 0);
      } finally {
        await client.unsafe(`
        drop trigger refuse_insert on safe_streets_halton.hrps_data;
        drop function safe_streets_halton.refuse_insert()`);
      }
    });

    it("reports a failed connection and skips every other check", async () => {
      // Nothing listens on port 1.
      const unreachable = postgres("postgres://user:pass@127.0.0.1:1/db", {
        connect_timeout: 2,
        max: 1,
      });
      try {
        const report = await runHealthChecks(unreachable, databaseName);
        assertEquals(names(report), ["connect:fail", "database:fail", "table:fail", "insert:fail"]);
      } finally {
        await unreachable.end({ timeout: 1 });
      }
    });
  },
);
