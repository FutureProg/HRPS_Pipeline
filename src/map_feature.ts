import * as v from "valibot";

export interface HrpsRow {
  caseNo: string | null;
  date: Date;
  description: string;
  location: string | null;
  city: string | null;
  latitude: number;
  longitude: number;
  globalId: string;
}

// ArcGIS sends coordinates as strings. An empty or non-numeric one would parse to NaN and be
// stored, so reject the record instead (the sync run fails loudly and the error is logged).
const CoordinateSchema = v.pipe(
  v.string(),
  v.check((text) => Number.isFinite(parseFloat(text)), "coordinate is not a number"),
);

const ArcgisFeatureAttributesSchema = v.object({
  CASE_NO: v.nullable(v.string()),
  DATE: v.number(),
  DESCRIPTION: v.string(),
  LOCATION: v.nullable(v.string()),
  CITY: v.nullable(v.string()),
  Latitude: CoordinateSchema,
  Longitude: CoordinateSchema,
  GlobalID: v.string(),
});

export function mapFeatureToRow(attributes: unknown): HrpsRow {
  const parsed = v.parse(ArcgisFeatureAttributesSchema, attributes);

  return {
    caseNo: parsed.CASE_NO,
    date: new Date(parsed.DATE),
    description: parsed.DESCRIPTION.trim(),
    location: parsed.LOCATION,
    city: parsed.CITY,
    latitude: parseFloat(parsed.Latitude),
    longitude: parseFloat(parsed.Longitude),
    globalId: parsed.GlobalID,
  };
}
