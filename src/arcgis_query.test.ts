import { describe, expect, it } from "vite-plus/test";
import { buildArcgisQueryParams } from "./arcgis_query.ts";

describe("buildArcgisQueryParams", () => {
  it("filters by the given date range", () => {
    const startDate = new Date("2026-09-05T00:00:00Z");
    const endDate = new Date("2026-09-12T00:00:00Z");

    const params = buildArcgisQueryParams(startDate, endDate, 0);

    expect(
      params.where.startsWith("((date between timestamp '2026-09-05' and timestamp '2026-09-12')"),
    ).toEqual(true);
  });

  it("sets the pagination offset and fixed query options", () => {
    const startDate = new Date("2026-09-05T00:00:00Z");
    const endDate = new Date("2026-09-12T00:00:00Z");

    const params = buildArcgisQueryParams(startDate, endDate, 200);

    expect(params.f).toEqual("json");
    expect(params.cacheHint).toEqual("true");
    expect(params.resultOffset).toEqual("200");
    expect(params.resultRecordCount).toEqual("100");
    expect(params.orderByFields).toEqual("DATE DESC, OBJECTID ASC");
    expect(params.outFields).toEqual("*");
    expect(params.returnGeometry).toEqual("false");
    expect(params.spatialRel).toEqual("esriSpatialRelIntersects");
  });

  it("also matches known traffic incident descriptions, raw and trimmed", () => {
    const startDate = new Date("2026-09-05T00:00:00Z");
    const endDate = new Date("2026-09-12T00:00:00Z");

    const params = buildArcgisQueryParams(startDate, endDate, 0);

    expect(params.where).toEqual(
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
