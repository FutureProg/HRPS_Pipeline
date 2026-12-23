import type { ArcgisPage } from "../arcgis_fetch.ts";
import type { DateRange } from "../date_range.ts";
import { buildArcgisQueryParams } from "../arcgis_query.ts";

/** One record as the HRPS layer returns it (the `attributes` object). */
export type FakeRecord = Record<string, unknown> & {
  GlobalID: string;
  DATE: number;
  DESCRIPTION: string;
  OBJECTID?: number;
};

/** A valid record, with sensible defaults. `date` is in milliseconds; `extra` overrides fields. */
export function fakeRecord(id: string, date: number, extra: Partial<FakeRecord> = {}): FakeRecord {
  return {
    GlobalID: id,
    DATE: date,
    DESCRIPTION: "MVC - PI",
    CASE_NO: null,
    LOCATION: "MAIN ST",
    CITY: "BURLINGTON",
    Latitude: "43.5",
    Longitude: "-79.8",
    ...extra,
  };
}

export interface FakeArcgisOptions {
  /** The most records the server returns per request, whatever the client asks for. */
  serverMaxRecords?: number;
  /**
   * How records that share the same DATE are ordered. "stable" keeps one fixed order for the
   * same query, which is what a real server does in practice. "reshuffled" picks a new order
   * on every request, the worst case ArcGIS allows when `orderByFields` has no unique tiebreaker.
   * A query that sorts by `OBJECTID ASC` after DATE gets one fixed order whatever this says.
   */
  tieOrder?: "stable" | "reshuffled";
  /** Seed for the reshuffled order, so a failing case can be replayed. */
  seed?: number;
}

/**
 * An in-process stand-in for the ArcGIS `query` endpoint. It does not know our query: it reads
 * the real parameters from `buildArcgisQueryParams`, so a change to the query text changes what
 * the fake returns. Assumed server behaviour (checked against the live service by the contract
 * test): `between timestamp 'a' and timestamp 'b'` is inclusive on both ends, at midnight UTC.
 */
export function createFakeArcgis(records: FakeRecord[], options: FakeArcgisOptions = {}) {
  const serverMax = options.serverMaxRecords ?? 100;
  let requestCount = 0;
  let rngState = options.seed ?? 1;

  function nextRandom(): number {
    // mulberry32: small, seedable, good enough to shuffle ties.
    rngState = (rngState + 0x6d2b79f5) | 0;
    let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  function matches(record: FakeRecord, where: string): boolean {
    const dates =
      /between timestamp '(\d{4}-\d{2}-\d{2})' and timestamp '(\d{4}-\d{2}-\d{2})'/.exec(where);
    const list = /description in \((.*?)\)/.exec(where);
    if (!dates || !list) throw new Error(`fake ArcGIS cannot read the where clause: ${where}`);
    const from = Date.parse(`${dates[1]}T00:00:00.000Z`);
    const to = Date.parse(`${dates[2]}T00:00:00.000Z`);
    const allowed = [...list[1].matchAll(/'([^']*)'/g)].map((m) => m[1]);
    const likeMvc = where.includes("description like '%MVC%'");
    const inRange = record.DATE >= from && record.DATE <= to;
    const describes =
      allowed.includes(record.DESCRIPTION) || (likeMvc && record.DESCRIPTION.includes("MVC"));
    return inRange && describes;
  }

  function query(params: Record<string, string>): ArcgisPage {
    requestCount += 1;
    const offset = Number(params.resultOffset);
    const asked = Number(params.resultRecordCount);
    const matching = records.filter((record) => matches(record, params.where));

    // Order by DATE DESC. Ties follow OBJECTID when the query asks for that, else keep input
    // order, or get a fresh shuffle per request.
    const tiesByObjectId = /OBJECTID\s+ASC/i.test(params.orderByFields ?? "");
    const keyed = matching.map((record, index) => ({
      record,
      tieKey: tiesByObjectId
        ? (record.OBJECTID ?? index)
        : options.tieOrder === "reshuffled"
          ? nextRandom()
          : index,
    }));
    keyed.sort((a, b) => b.record.DATE - a.record.DATE || a.tieKey - b.tieKey);

    const size = Math.min(asked, serverMax);
    const features = keyed
      .slice(offset, offset + size)
      .map(({ record }) => ({ attributes: record }));
    return { features, exceededTransferLimit: offset + size < keyed.length };
  }

  return {
    /** Same shape as `SyncDeps.fetchPage`, built from the real query parameters. */
    fetchPage: (range: DateRange, offset: number): Promise<ArcgisPage> =>
      Promise.resolve(query(buildArcgisQueryParams(range.startDate, range.endDate, offset))),
    /** Answers a request to the real ArcGIS URL, for tests that replace global `fetch`. */
    handleUrl: (url: string): ArcgisPage => query(Object.fromEntries(new URL(url).searchParams)),
    get requestCount() {
      return requestCount;
    },
  };
}
