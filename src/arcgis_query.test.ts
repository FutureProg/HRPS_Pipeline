import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { buildArcgisQueryParams } from "./arcgis_query.ts";

describe("buildArcgisQueryParams", () => {
  it("filters by the given date range", () => {
    const startDate = new Date("2026-09-05T00:00:00Z");
    const endDate = new Date("2026-09-12T00:00:00Z");

    const params = buildArcgisQueryParams(startDate, endDate, 0);

    assertEquals(
      params.where.startsWith(
        "((date between timestamp '2026-09-05' and timestamp '2026-09-12')",
      ),
      true,
    );
  });

  it("sets the pagination offset and fixed query options", () => {
    const startDate = new Date("2026-09-05T00:00:00Z");
    const endDate = new Date("2026-09-12T00:00:00Z");

    const params = buildArcgisQueryParams(startDate, endDate, 200);

    assertEquals(params.f, "json");
    assertEquals(params.cacheHint, "true");
    assertEquals(params.resultOffset, "200");
    assertEquals(params.resultRecordCount, "100");
    assertEquals(params.orderByFields, "DATE DESC");
    assertEquals(params.outFields, "*");
    assertEquals(params.returnGeometry, "false");
    assertEquals(params.spatialRel, "esriSpatialRelIntersects");
  });

  it("also matches known traffic incident descriptions, raw and trimmed", () => {
    const startDate = new Date("2026-09-05T00:00:00Z");
    const endDate = new Date("2026-09-12T00:00:00Z");

    const params = buildArcgisQueryParams(startDate, endDate, 0);

    assertEquals(
      params.where,
      "((date between timestamp '2026-09-05' and timestamp '2026-09-12') and " +
        "(description in (" +
        "' MVC - PI', ' THEFT OF BICYCLE', ' ROADSIDE TEST', ' MVC - HIT & RUN', " +
        "' DANGEROUS OPERATION - TRAFFIC', ' MVC - FATALITY', ' IMPAIRED DRIVING', " +
        "'MVC - PI', 'THEFT OF BICYCLE', 'ROADSIDE TEST', 'MVC - HIT & RUN', " +
        "'DANGEROUS OPERATION - TRAFFIC', 'MVC - FATALITY', 'IMPAIRED DRIVING'" +
        ") or description like '%MVC%'))",
    );
  });
});
