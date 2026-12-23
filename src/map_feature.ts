import * as v from "valibot";
import type { hrpsData } from "./db/schema.ts";

/** A row of hrps_data as the pipeline maps it: everything except the bookkeeping timestamps. */
export type HrpsRow = Omit<typeof hrpsData.$inferSelect, "insertedAt" | "updatedAt">;

/** A record whose latitude or longitude is empty or not a number. The sync skips and reports it. */
export class InvalidCoordinatesError extends Error {
  constructor(readonly globalId: string) {
    super(`record ${globalId} has a coordinate that is not a number`);
    this.name = "InvalidCoordinatesError";
  }
}

const ArcgisFeatureAttributesSchema = v.object({
  CASE_NO: v.nullable(v.string()),
  DATE: v.number(),
  DESCRIPTION: v.string(),
  LOCATION: v.nullable(v.string()),
  CITY: v.nullable(v.string()),
  Latitude: v.string(),
  Longitude: v.string(),
  GlobalID: v.string(),
});

export function mapFeatureToRow(attributes: unknown): HrpsRow {
  const parsed = v.parse(ArcgisFeatureAttributesSchema, attributes);

  const latitude = parseFloat(parsed.Latitude);
  const longitude = parseFloat(parsed.Longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw new InvalidCoordinatesError(parsed.GlobalID);
  }

  return {
    caseNo: parsed.CASE_NO,
    date: new Date(parsed.DATE),
    description: parsed.DESCRIPTION.trim(),
    location: parsed.LOCATION,
    city: parsed.CITY,
    latitude,
    longitude,
    globalId: parsed.GlobalID,
  };
}
