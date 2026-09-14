import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { isAuthorized, parseOverrideParams } from "./http_handler_helpers.ts";

describe("parseOverrideParams", () => {
  it("returns null when no override params are given", () => {
    const url = new URL("https://example.com/sync");

    assertEquals(parseOverrideParams(url), null);
  });

  it("parses start_date and end_date into a window", () => {
    const url = new URL(
      "https://example.com/sync?start_date=2026-01-01&end_date=2026-01-31",
    );

    assertEquals(parseOverrideParams(url), {
      startDate: new Date("2026-01-01T00:00:00.000Z"),
      endDate: new Date("2026-01-31T00:00:00.000Z"),
    });
  });
});

describe("isAuthorized", () => {
  it("rejects a request with no Authorization header", () => {
    const request = new Request("https://example.com/sync");

    assertEquals(isAuthorized(request, "correct-secret"), false);
  });

  it("accepts a matching Bearer token", () => {
    const request = new Request("https://example.com/sync", {
      headers: { Authorization: "Bearer correct-secret" },
    });

    assertEquals(isAuthorized(request, "correct-secret"), true);
  });

  it("rejects a mismatched Bearer token", () => {
    const request = new Request("https://example.com/sync", {
      headers: { Authorization: "Bearer wrong-secret" },
    });

    assertEquals(isAuthorized(request, "correct-secret"), false);
  });
});
