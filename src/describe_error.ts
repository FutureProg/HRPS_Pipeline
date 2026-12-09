export interface ErrorDescription {
  name: string;
  message: string;
  // Postgres fields, present on errors from the postgres.js driver.
  code?: string;
  detail?: string;
  hint?: string;
  constraint?: string;
  table?: string;
  column?: string;
  cause?: ErrorDescription;
}

const POSTGRES_FIELDS = ["code", "detail", "hint", "constraint", "table", "column"] as const;

/**
 * Flattens an error and its `cause` chain into plain data that is safe to log. Drizzle wraps
 * driver errors in a "Failed query" error whose message is only the SQL text; the actual
 * Postgres reason (permission denied, duplicate row, bad value) sits in `cause`, which a plain
 * `error.message` log drops.
 */
export function describeError(error: unknown, depth = 0): ErrorDescription {
  if (!(error instanceof Error)) {
    return { name: "NonError", message: String(error) };
  }

  const description: ErrorDescription = {
    name: error.name,
    message: error.message,
  };
  const fields = error as unknown as Record<string, unknown>;
  for (const field of POSTGRES_FIELDS) {
    const value = fields[field];
    if (typeof value === "string" && value !== "") description[field] = value;
  }
  if (error.cause !== undefined && depth < 4) {
    description.cause = describeError(error.cause, depth + 1);
  }
  return description;
}
