export interface OverrideWindow {
  startDate: Date;
  endDate: Date;
}

export function parseOverrideParams(url: URL): OverrideWindow | null {
  const startDateParam = url.searchParams.get("start_date");
  const endDateParam = url.searchParams.get("end_date");

  if (startDateParam === null || endDateParam === null) {
    return null;
  }

  return {
    startDate: new Date(`${startDateParam}T00:00:00.000Z`),
    endDate: new Date(`${endDateParam}T00:00:00.000Z`),
  };
}

export function isAuthorized(request: Request, secret: string): boolean {
  return request.headers.get("Authorization") === `Bearer ${secret}`;
}
