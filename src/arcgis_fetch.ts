import { Data, Effect, Schedule } from "effect";

export interface ArcgisPage {
  features: { attributes: Record<string, unknown> }[];
  exceededTransferLimit?: boolean;
}

/** One attempt at one page. `signal` aborts when the attempt times out. */
export type PageAttempt = (signal: AbortSignal) => Promise<ArcgisPage>;

export const ATTEMPT_TIMEOUT_MS = 20_000;
export const MAX_RETRIES = 3;
export const PAGE_PAUSE_MS = 2_000;

/** The request never got a complete answer: DNS, connection reset, aborted body. */
export class ArcgisNetworkError extends Data.TaggedError("ArcgisNetworkError")<{
  message: string;
  cause?: unknown;
}> {}

export class ArcgisTimeoutError extends Data.TaggedError("ArcgisTimeoutError")<{
  message: string;
}> {}

export class ArcgisHttpError extends Data.TaggedError("ArcgisHttpError")<{
  message: string;
  status: number;
}> {}

/** ArcGIS reports many failures as HTTP 200 with an `error` object in the body. */
export class ArcgisServiceError extends Data.TaggedError("ArcgisServiceError")<{
  message: string;
  code: number;
}> {}

/** A 200 answer that is neither a page of features nor an ArcGIS error. */
export class ArcgisResponseError extends Data.TaggedError("ArcgisResponseError")<{
  message: string;
  cause?: unknown;
}> {}

/** Thrown by a page attempt when another ArcGIS request would pass the per-run budget. */
export class PageBudgetExhausted extends Data.TaggedError("PageBudgetExhausted") {}

const arcgisErrors = [
  ArcgisNetworkError,
  ArcgisTimeoutError,
  ArcgisHttpError,
  ArcgisServiceError,
  ArcgisResponseError,
];

/** Every way a request to ArcGIS can fail. Taken from the list above, so the two cannot drift. */
export type ArcgisError = InstanceType<(typeof arcgisErrors)[number]>;

const isArcgisError = (error: unknown): error is ArcgisError =>
  arcgisErrors.some((type) => error instanceof type);

/** True for failures that may well succeed on another try. A 4xx never does. */
export function isTransient(error: unknown): error is ArcgisError {
  if (error instanceof ArcgisNetworkError || error instanceof ArcgisTimeoutError) return true;
  if (error instanceof ArcgisHttpError) return error.status === 429 || error.status >= 500;
  if (error instanceof ArcgisServiceError) return error.code === 429 || error.code >= 500;
  return false;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** A single ArcGIS request (one subrequest), with every failure turned into a typed error. */
export async function requestPage(url: string, signal: AbortSignal): Promise<ArcgisPage> {
  const networkError = (cause: unknown) =>
    new ArcgisNetworkError({ message: `ArcGIS request failed: ${messageOf(cause)}`, cause });

  let response: Response;
  try {
    response = await fetch(url, { signal });
  } catch (cause) {
    throw networkError(cause);
  }
  if (!response.ok) {
    // Release the connection: the body of an error page is of no use.
    await response.body?.cancel();
    throw new ArcgisHttpError({
      message: `ArcGIS request failed: ${response.status} ${response.statusText}`,
      status: response.status,
    });
  }

  let body: Partial<ArcgisPage> & {
    error?: { code?: number; message?: string; details?: string[] };
  };
  try {
    body = await response.json();
  } catch (cause) {
    if (!(cause instanceof SyntaxError)) throw networkError(cause);
    throw new ArcgisResponseError({
      message: "ArcGIS answered with a body that is not JSON",
      cause,
    });
  }

  if (body?.error) {
    const { code = 0, message = "", details = [] } = body.error;
    throw new ArcgisServiceError({
      message: `ArcGIS returned error ${code}: ${[message, ...details].join(" ")}`,
      code,
    });
  }
  if (!Array.isArray(body?.features)) {
    throw new ArcgisResponseError({ message: "ArcGIS answered without a features list" });
  }
  return body as ArcgisPage;
}

// About 1 s, 2 s, then 4 s, each moved by up to 20% either way.
const backoff = Schedule.exponential("1 second").pipe(Schedule.jittered);

/**
 * Fetches one page, giving each attempt a time limit and retrying transient failures. Every
 * attempt calls `attempt` again, so a caller that counts subrequests sees each one. An attempt
 * fails with an ArcGIS error or `PageBudgetExhausted`; anything else it throws is a bug, not a
 * failure to handle, so it comes straight back out as a defect.
 */
export function fetchWithRetry(
  attempt: PageAttempt,
  onTransientFailure: (error: ArcgisError, attemptNumber: number) => void = () => {},
): Effect.Effect<ArcgisPage, ArcgisError | PageBudgetExhausted> {
  return Effect.suspend(() => {
    let attemptNumber = 0;
    return Effect.tryPromise({
      try: (signal) => {
        attemptNumber += 1;
        return attempt(signal);
      },
      catch: (error) => error,
    }).pipe(
      Effect.catch((error) =>
        isArcgisError(error) || error instanceof PageBudgetExhausted
          ? Effect.fail(error)
          : Effect.die(error),
      ),
      Effect.timeoutOrElse({
        duration: ATTEMPT_TIMEOUT_MS,
        orElse: () =>
          Effect.fail(
            new ArcgisTimeoutError({
              message: `ArcGIS request timed out after ${ATTEMPT_TIMEOUT_MS / 1000} s`,
            }),
          ),
      }),
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (isTransient(error)) onTransientFailure(error, attemptNumber);
        }),
      ),
      Effect.retry({ schedule: backoff, times: MAX_RETRIES, while: isTransient }),
    );
  });
}

/** Follows the pages of one query, pausing between them. */
export function fetchAllFeatures<E>(
  fetchPage: (offset: number) => Effect.Effect<ArcgisPage, E>,
): Effect.Effect<Record<string, unknown>[], E> {
  return Effect.gen(function* () {
    const results: Record<string, unknown>[] = [];
    let offset = 0;

    while (true) {
      const page = yield* fetchPage(offset);
      results.push(...page.features.map((f) => f.attributes));

      if (!page.exceededTransferLimit) {
        return results;
      }

      yield* Effect.sleep(PAGE_PAUSE_MS);
      offset += page.features.length;
    }
  });
}
