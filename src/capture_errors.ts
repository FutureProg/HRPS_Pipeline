export interface ErrorReporter {
  captureException(error: unknown): unknown;
  flush(timeoutMs: number): Promise<unknown>;
}

const FLUSH_TIMEOUT_MS = 2000;

// Deno.cron and Deno.serve both swallow handler errors (logging them and
// moving on), so they never reach Sentry's global handlers. Report them
// explicitly, and flush before rethrowing since the isolate may freeze as
// soon as the handler settles.
export async function captureAndRethrow<T>(
  reporter: ErrorReporter,
  fn: () => Promise<T>,
): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    reporter.captureException(error);
    await reporter.flush(FLUSH_TIMEOUT_MS);
    throw error;
  }
}
