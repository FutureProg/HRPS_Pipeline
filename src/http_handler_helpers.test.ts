import { assertEquals } from "@std/assert";
import { isAuthorized, parseOverrideParams } from "./http_handler_helpers.ts";

Deno.test("parseOverrideParams: returns null when no override params are given", () => {
  const url = new URL("https://example.com/sync");

  assertEquals(parseOverrideParams(url), null);
});

Deno.test("parseOverrideParams: parses start_date and end_date into a window", () => {
  const url = new URL(
    "https://example.com/sync?start_date=2026-01-01&end_date=2026-01-31",
  );

  assertEquals(parseOverrideParams(url), {
    startDate: new Date("2026-01-01T00:00:00.000Z"),
    endDate: new Date("2026-01-31T00:00:00.000Z"),
  });
});

Deno.test("isAuthorized: rejects a request with no Authorization header", () => {
  const request = new Request("https://example.com/sync");

  assertEquals(isAuthorized(request, "correct-secret"), false);
});

Deno.test("isAuthorized: accepts a matching Bearer token", () => {
  const request = new Request("https://example.com/sync", {
    headers: { Authorization: "Bearer correct-secret" },
  });

  assertEquals(isAuthorized(request, "correct-secret"), true);
});

Deno.test("isAuthorized: rejects a mismatched Bearer token", () => {
  const request = new Request("https://example.com/sync", {
    headers: { Authorization: "Bearer wrong-secret" },
  });

  assertEquals(isAuthorized(request, "correct-secret"), false);
});
