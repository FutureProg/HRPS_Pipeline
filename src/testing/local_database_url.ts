export const DEFAULT_TEST_DATABASE_URL = "postgres://postgres:postgres@localhost:5432/postgres";

/**
 * The tests drop and recreate the safe_streets_halton schema, so they must never point at a
 * real database. Returns the url if its host is local, and throws otherwise.
 */
export function assertLocalDatabaseUrl(url: string): string {
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname)) {
    throw new Error("TEST_DATABASE_URL must point at a local throwaway database (localhost)");
  }
  return url;
}
