const TRAFFIC_DESCRIPTIONS = [
  " MVC - PI",
  " THEFT OF BICYCLE",
  " ROADSIDE TEST",
  " MVC - HIT & RUN",
  " DANGEROUS OPERATION - TRAFFIC",
  " MVC - FATALITY",
  " IMPAIRED DRIVING",
];

function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

// HRPS's DESCRIPTION values are inconsistently padded with a leading space
// depending on the export/query path, so both variants are matched.
function buildDescriptionInList(): string {
  const withTrimmed = [...TRAFFIC_DESCRIPTIONS, ...TRAFFIC_DESCRIPTIONS.map((d) => d.trim())];
  return withTrimmed.map((d) => `'${d}'`).join(", ");
}

function buildWhereClause(startDate: Date, endDate: Date): string {
  return `((date between timestamp '${formatDate(startDate)}' and timestamp '${formatDate(
    endDate,
  )}') and (description in (${buildDescriptionInList()}) or description like '%MVC%'))`;
}

export function buildArcgisQueryParams(
  startDate: Date,
  endDate: Date,
  offset: number,
): Record<string, string> {
  return {
    f: "json",
    cacheHint: "true",
    resultOffset: String(offset),
    resultRecordCount: "100",
    where: buildWhereClause(startDate, endDate),
    // OBJECTID is unique, so records that share a DATE keep one order across page requests.
    orderByFields: "DATE DESC, OBJECTID ASC",
    outFields: "*",
    returnGeometry: "false",
    spatialRel: "esriSpatialRelIntersects",
  };
}
