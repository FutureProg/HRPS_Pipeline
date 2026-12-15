import { assertEquals, assertThrows } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import fc from "fast-check";
import { ValiError } from "valibot";
import { InvalidCoordinatesError, mapFeatureToRow } from "./map_feature.ts";

describe("mapFeatureToRow", () => {
  it("maps ArcGIS attributes to a DB row, trimming description and parsing coordinates", () => {
    const row = mapFeatureToRow({
      OBJECTID: 1,
      CASE_NO: "202500324793",
      DATE: 1760114700000,
      DESCRIPTION: " MVC - HIT & RUN",
      LOCATION: "APPLEBY LI",
      CITY: "BURLINGTON",
      Latitude: "43.40661464753334",
      Longitude: "-79.80799350837393",
      GlobalID: "bb8e0cb6-6b9a-4666-b97a-50ffb1353f68",
    });

    assertEquals(row, {
      caseNo: "202500324793",
      date: new Date(1760114700000),
      description: "MVC - HIT & RUN",
      location: "APPLEBY LI",
      city: "BURLINGTON",
      latitude: 43.40661464753334,
      longitude: -79.80799350837393,
      globalId: "bb8e0cb6-6b9a-4666-b97a-50ffb1353f68",
    });
  });

  it("passes through null for nullable ArcGIS fields", () => {
    const row = mapFeatureToRow({
      OBJECTID: 2,
      CASE_NO: null,
      DATE: 1760114700000,
      DESCRIPTION: "MVC - PI",
      LOCATION: null,
      CITY: null,
      Latitude: "43.4",
      Longitude: "-79.8",
      GlobalID: "another-global-id",
    });

    assertEquals(row.caseNo, null);
    assertEquals(row.location, null);
    assertEquals(row.city, null);
  });

  it("throws a ValiError when a required ArcGIS field is missing or the wrong shape", () => {
    assertThrows(
      () =>
        mapFeatureToRow({
          OBJECTID: 3,
          CASE_NO: "202500000000",
          DATE: 1760114700000,
          // DESCRIPTION missing entirely
          LOCATION: "MAIN ST",
          CITY: "BURLINGTON",
          Latitude: "43.4",
          Longitude: "-79.8",
          GlobalID: "yet-another-global-id",
        }),
      ValiError,
    );
  });
});

describe("mapFeatureToRow (bad coordinates)", () => {
  it("throws InvalidCoordinatesError, naming the record, for an empty or non-numeric coordinate", () => {
    const base = {
      CASE_NO: null,
      DATE: 1760114700000,
      DESCRIPTION: "MVC - PI",
      LOCATION: null,
      CITY: null,
      Latitude: "43.4",
      Longitude: "-79.8",
      GlobalID: "abc",
    };
    for (const bad of [{ Latitude: "" }, { Longitude: "n/a" }, { Latitude: "  " }]) {
      let error: unknown;
      try {
        mapFeatureToRow({ ...base, ...bad });
      } catch (caught) {
        error = caught;
      }
      assertEquals(error instanceof InvalidCoordinatesError, true);
      assertEquals((error as InvalidCoordinatesError).globalId, "abc");
    }
  });
});

describe("mapFeatureToRow (properties)", () => {
  const featureArb = fc.record({
    CASE_NO: fc.option(fc.string(), { nil: null }),
    DATE: fc.integer({ min: 0, max: 4_000_000_000_000 }),
    DESCRIPTION: fc.string(),
    LOCATION: fc.option(fc.string(), { nil: null }),
    CITY: fc.option(fc.string(), { nil: null }),
    Latitude: fc.double({ min: 40, max: 50, noNaN: true }).map(String),
    Longitude: fc.double({ min: -85, max: -75, noNaN: true }).map(String),
    GlobalID: fc.uuid(),
  });

  it("keeps the instant, id and coordinates, and trims only the description", () => {
    fc.assert(
      fc.property(featureArb, (f) => {
        const row = mapFeatureToRow(f);
        return (
          row.date.getTime() === f.DATE &&
          row.globalId === f.GlobalID &&
          row.description === f.DESCRIPTION.trim() &&
          row.caseNo === f.CASE_NO &&
          row.location === f.LOCATION &&
          row.city === f.CITY &&
          row.latitude === Number(f.Latitude) &&
          row.longitude === Number(f.Longitude)
        );
      }),
    );
  });

  it("never returns NaN coordinates: junk text in a coordinate is rejected or parsed to a number", () => {
    fc.assert(
      fc.property(featureArb, fc.string(), (f, junk) => {
        try {
          const row = mapFeatureToRow({ ...f, Latitude: junk });
          return Number.isFinite(row.latitude);
        } catch {
          return true;
        }
      }),
    );
  });
});
