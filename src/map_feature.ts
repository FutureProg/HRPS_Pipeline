export interface HrpsRow {
  caseNo: string;
  date: Date;
  description: string;
  location: string;
  city: string;
  latitude: number;
  longitude: number;
  globalId: string;
}

export function mapFeatureToRow(
  attributes: Record<string, unknown>,
): HrpsRow {
  return {
    caseNo: attributes.CASE_NO as string,
    date: new Date(attributes.DATE as number),
    description: (attributes.DESCRIPTION as string).trim(),
    location: attributes.LOCATION as string,
    city: attributes.CITY as string,
    latitude: parseFloat(attributes.Latitude as string),
    longitude: parseFloat(attributes.Longitude as string),
    globalId: attributes.GlobalID as string,
  };
}
