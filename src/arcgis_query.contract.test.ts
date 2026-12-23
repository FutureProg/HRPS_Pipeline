import { describe, expect, it } from "vite-plus/test";
import { Effect } from "effect";
import { fetchAllFeatures, type ArcgisPage } from "./arcgis_fetch.ts";
import { buildArcgisQueryParams } from "./arcgis_query.ts";
import { ARCGIS_BASE_URL, MS_PER_DAY } from "./constants.ts";
import { isoDate } from "./date_range.ts";
import { mapFeatureToRow } from "./map_feature.ts";

// Checks our assumptions about the real HRPS ArcGIS service. Read-only, public data, no secrets.
// It runs weekly (see .github/workflows/contract.yml) and on demand with `pnpm run test:contract`,
// never as a required check: a failure means the service changed, or the network was down.

const LAYER_URL = ARCGIS_BASE_URL.replace(/\/query$/, "");
const isoDay = (ms: number) => isoDate(new Date(ms));

async function getJson(url: string): Promise<any> {
  // The service is public and sometimes slow; retry transient failures a couple of times.
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body: any = await response.json();
      if (body.error) throw new Error(`ArcGIS error: ${JSON.stringify(body.error)}`);
      return body;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
    }
  }
  throw lastError;
}

const queryUrl = (params: Record<string, string>) =>
  `${ARCGIS_BASE_URL}?${new URLSearchParams(params).toString()}`;

/** A page request built exactly the way the Worker builds it. */
async function fetchOurPage(startDate: Date, endDate: Date, offset: number): Promise<ArcgisPage> {
  return await getJson(queryUrl(buildArcgisQueryParams(startDate, endDate, offset)));
}

/** Every record of a window, paged the way the Worker pages (pauses included). */
const fetchOurFeatures = (startDate: Date, endDate: Date) =>
  Effect.runPromise(
    fetchAllFeatures((offset) => Effect.tryPromise(() => fetchOurPage(startDate, endDate, offset))),
  );

// A fixed, finished window: ending three days ago, so records added during the run cannot shift
// the paging offsets.
const END = new Date(isoDay(Date.now() - 3 * MS_PER_DAY) + "T00:00:00.000Z");
const START = new Date(END.getTime() - 60 * MS_PER_DAY);

describe("ArcGIS Crime_Map service (live contract)", () => {
  it("still has the fields, with the types, that our mapping reads", async () => {
    const layer = await getJson(`${LAYER_URL}?f=json`);
    const types = Object.fromEntries(layer.fields.map((f: any) => [f.name, f.type]));

    expect(types).toEqual({
      OBJECTID: "esriFieldTypeOID",
      CASE_NO: "esriFieldTypeString",
      DATE: "esriFieldTypeDate",
      DESCRIPTION: "esriFieldTypeString",
      LOCATION: "esriFieldTypeString",
      CITY: "esriFieldTypeString",
      Latitude: "esriFieldTypeString",
      Longitude: "esriFieldTypeString",
      GlobalID: "esriFieldTypeGlobalID",
    });
  });

  it("returns every record of a recent window exactly once when paged with our query", async () => {
    const expected = await getJson(
      queryUrl({
        ...buildArcgisQueryParams(START, END, 0),
        returnCountOnly: "true",
      }),
    );

    const features = await fetchOurFeatures(START, END);

    // The page size we ask for is honoured and records are not skipped or repeated, even though
    // many records share a DATE. If this fails, the tie risk in the paging query is real.
    expect(features.length).toEqual(expected.count);
    expect(new Set(features.map((f) => f.OBJECTID)).size).toEqual(expected.count);
    expect(expected.count > 0).toEqual(true);
  });

  it("returns records that our row mapping accepts, with usable coordinates", async () => {
    const page = await fetchOurPage(START, END, 0);

    expect(page.features.length > 0).toEqual(true);
    for (const feature of page.features) {
      const row = mapFeatureToRow(feature.attributes);
      expect(Number.isFinite(row.latitude) && Number.isFinite(row.longitude)).toEqual(true);
    }
  });

  it("takes OBJECTID as a tiebreaker in orderByFields", async () => {
    const params = {
      ...buildArcgisQueryParams(START, END, 0),
      orderByFields: "DATE DESC, OBJECTID ASC",
    };
    const page = await getJson(queryUrl(params));

    expect(page.features.length > 0).toEqual(true);
  });

  describe("date range edges (what the fake ArcGIS assumes)", () => {
    const between = (from: string, to: string) =>
      queryUrl({
        f: "json",
        where: `date between timestamp '${from}' and timestamp '${to}'`,
        outFields: "OBJECTID,DATE",
        returnGeometry: "false",
        orderByFields: "DATE DESC",
        resultRecordCount: "2000",
      });

    it("includes a record at exactly midnight on both the start and the end day", async () => {
      const page = await fetchOurFeatures(START, END);
      const atMidnight = page.find((f) => (f.DATE as number) % MS_PER_DAY === 0);
      if (!atMidnight) return; // none in this window; nothing to check this week
      const day = isoDay(atMidnight.DATE as number);

      const asBoth = await getJson(between(day, day));

      expect(
        asBoth.features.some((f: any) => f.attributes.OBJECTID === atMidnight.OBJECTID),
      ).toEqual(true);
    });

    it("leaves out records later on the end day (so the routine sync ends tomorrow)", async () => {
      // Records carry real times, but `between ... and timestamp 'D'` stops at D 00:00. That is
      // why the routine sync ends its window at tomorrow's date: otherwise everything from the
      // current day would wait for a later run. If this starts failing, the service now includes
      // the whole end day and that extra day is no longer needed.
      const newest = (
        await getJson(
          queryUrl({
            f: "json",
            where: "1=1",
            outFields: "OBJECTID,DATE",
            orderByFields: "DATE DESC",
            resultRecordCount: "1",
            returnGeometry: "false",
          }),
        )
      ).features[0].attributes;
      expect(newest.DATE % MS_PER_DAY !== 0).toEqual(true);

      const day = isoDay(newest.DATE);
      const dayBefore = isoDay(newest.DATE - MS_PER_DAY);
      const included = await getJson(between(dayBefore, day));

      expect(included.features.some((f: any) => f.attributes.OBJECTID === newest.OBJECTID)).toEqual(
        false,
      );
    });
  });
});
