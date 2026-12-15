import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { vi } from "vite-plus/test";
import {
  ArcgisHttpError,
  ArcgisNetworkError,
  ArcgisResponseError,
  ArcgisServiceError,
  ArcgisTimeoutError,
  type ArcgisPage,
  fetchAllFeatures,
  fetchWithRetry,
  type PageAttempt,
  requestPage,
} from "./arcgis_fetch.ts";
import { describeError } from "./describe_error.ts";
import { runWithTestClock } from "./testing/run_with_test_clock.ts";

const page = (ids: number[], exceededTransferLimit = false): ArcgisPage => ({
  features: ids.map((id) => ({ attributes: { OBJECTID: id } })),
  exceededTransferLimit,
});

/** Runs a test program on a clock that only moves when the test says so. */
const onTestClock = (program: Effect.Effect<void, unknown>) =>
  Effect.runPromise(program.pipe(Effect.provide(TestClock.layer())));

describe("fetchAllFeatures", () => {
  it("returns all attributes from a single page when the limit isn't exceeded", async () => {
    const results = await runWithTestClock(fetchAllFeatures(() => Effect.succeed(page([1, 2]))));

    assertEquals(results, [{ OBJECTID: 1 }, { OBJECTID: 2 }]);
  });

  it("follows exceededTransferLimit by requesting the next offset", async () => {
    const offsets: number[] = [];

    const results = await runWithTestClock(
      fetchAllFeatures((offset) => {
        offsets.push(offset);
        return Effect.succeed(offset === 0 ? page([1, 2], true) : page([3]));
      }),
    );

    assertEquals(offsets, [0, 2]);
    assertEquals(results, [{ OBJECTID: 1 }, { OBJECTID: 2 }, { OBJECTID: 3 }]);
  });

  it("pauses 2 s before asking for the next page", async () => {
    let requests = 0;
    await onTestClock(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(
          fetchAllFeatures((offset) => {
            requests += 1;
            return Effect.succeed(offset === 0 ? page([1], true) : page([]));
          }),
        );
        yield* TestClock.adjust("1999 millis");
        assertEquals(requests, 1);
        yield* TestClock.adjust("1 millis");
        assertEquals(requests, 2);
        yield* Fiber.join(fiber);
      }),
    );
  });
});

/** Fails with each of `failures` in turn, then answers with a page. */
function flaky(...failures: unknown[]) {
  const state = { attempts: 0 };
  const attempt: PageAttempt = () => {
    const failure = failures[state.attempts];
    state.attempts += 1;
    return failure ? Promise.reject(failure) : Promise.resolve(page([1]));
  };
  return { state, attempt };
}

async function failureOf(attempt: PageAttempt): Promise<unknown> {
  try {
    await runWithTestClock(fetchWithRetry(attempt));
  } catch (error) {
    return error;
  }
  throw new Error("expected the fetch to fail");
}

const http = (status: number) => new ArcgisHttpError({ message: `HTTP ${status}`, status });
const service = (code: number) => new ArcgisServiceError({ message: `error ${code}`, code });

describe("fetchWithRetry", () => {
  const transient: [string, unknown][] = [
    ["a network error", new ArcgisNetworkError({ message: "reset" })],
    ["HTTP 429", http(429)],
    ["HTTP 500", http(500)],
    ["HTTP 503", http(503)],
    ["an error body with code 429", service(429)],
    ["an error body with code 504", service(504)],
  ];
  for (const [name, failure] of transient) {
    it(`retries ${name}`, async () => {
      const { state, attempt } = flaky(failure);

      const result = await runWithTestClock(fetchWithRetry(attempt));

      assertEquals(state.attempts, 2);
      assertEquals(result, page([1]));
    });
  }

  const permanent: [string, unknown][] = [
    ["HTTP 400", http(400)],
    ["HTTP 404", http(404)],
    ["an error body with code 400", service(400)],
    ["a body that is not a page", new ArcgisResponseError({ message: "no features" })],
    ["an error it does not know", new Error("boom")],
  ];
  for (const [name, failure] of permanent) {
    it(`does not retry ${name}`, async () => {
      const { state, attempt } = flaky(failure);

      assertEquals(await failureOf(attempt), failure);
      assertEquals(state.attempts, 1);
    });
  }

  it("gives up after 3 retries with the last failure", async () => {
    const { state, attempt } = flaky(http(500), http(500), http(500), http(503), http(500));

    const error = await failureOf(attempt);

    assertEquals(state.attempts, 4);
    assertEquals((error as ArcgisHttpError).status, 503);
  });

  it("backs off about 1 s, 2 s, then 4 s, with jitter of 20%", async () => {
    const { state, attempt } = flaky(http(500), http(500), http(500));

    await onTestClock(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(fetchWithRetry(attempt));
        // Move the clock 1 ms at a time and note when each new attempt starts.
        const startedAt = [0];
        for (let now = 1; now <= 10_000; now++) {
          yield* TestClock.adjust(1);
          if (state.attempts > startedAt.length) startedAt.push(now);
        }
        const gaps = startedAt.slice(1).map((time, i) => time - startedAt[i]);

        assertEquals(gaps.length, 3);
        for (const [i, nominal] of [1000, 2000, 4000].entries()) {
          assertEquals(gaps[i] >= nominal * 0.8 && gaps[i] <= nominal * 1.2 + 1, true);
        }
        yield* Fiber.join(fiber);
      }),
    );
  });

  it("aborts an attempt after 20 s and tries again", async () => {
    const signals: AbortSignal[] = [];
    // Never answers, and ignores the signal: the time limit must work anyway.
    const attempt: PageAttempt = (signal) => {
      signals.push(signal);
      return new Promise(() => {});
    };

    await onTestClock(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(Effect.flip(fetchWithRetry(attempt)));
        yield* TestClock.adjust(19_999);
        assertEquals(signals[0].aborted, false);
        yield* TestClock.adjust(1);
        assertEquals(signals[0].aborted, true);
        // Three more attempts of 20 s each, plus the longest possible backoff.
        yield* TestClock.adjust(60_000 + 1200 + 2400 + 4800);

        const error = yield* Fiber.join(fiber);
        assertEquals(error instanceof ArcgisTimeoutError, true);
        assertEquals(signals.length, 4);
      }),
    );
  });

  it("reports each transient failure with its attempt number", async () => {
    const reported: number[] = [];
    const { attempt } = flaky(http(500), http(500));

    await runWithTestClock(fetchWithRetry(attempt, (_error, n) => reported.push(n)));

    assertEquals(reported, [1, 2]);
  });
});

describe("requestPage", () => {
  async function answer(respond: () => Promise<Response>): Promise<unknown> {
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(respond);
    try {
      return await requestPage("https://example.com", new AbortController().signal);
    } catch (error) {
      return error;
    } finally {
      spy.mockRestore();
    }
  }

  it("returns a page of features", async () => {
    assertEquals(await answer(async () => Response.json(page([1]))), page([1]));
  });

  it("raises ArcgisHttpError for a failing status", async () => {
    const error = await answer(
      async () => new Response("down", { status: 503, statusText: "Service Unavailable" }),
    );

    assertEquals(error instanceof ArcgisHttpError, true);
    assertEquals(describeError(error), {
      name: "ArcgisHttpError",
      message: "ArcGIS request failed: 503 Service Unavailable",
    });
  });

  it("raises ArcgisServiceError for an error body sent with status 200", async () => {
    // The shape the live service answers with for a bad query.
    const error = await answer(async () =>
      Response.json({
        error: { code: 400, message: "Cannot perform query.", details: ["Invalid field"] },
      }),
    );

    assertEquals(error instanceof ArcgisServiceError, true);
    assertEquals((error as ArcgisServiceError).code, 400);
    assertEquals(
      (error as Error).message,
      "ArcGIS returned error 400: Cannot perform query. Invalid field",
    );
  });

  it("keeps the real cause of a network failure", async () => {
    const error = await answer(async () => {
      throw new TypeError("connection reset");
    });

    assertEquals(error instanceof ArcgisNetworkError, true);
    assertEquals(describeError(error).cause, { name: "TypeError", message: "connection reset" });
  });

  it("raises ArcgisResponseError for a body that is not JSON", async () => {
    const error = await answer(async () => new Response("<html>maintenance</html>"));

    assertEquals(error instanceof ArcgisResponseError, true);
  });

  it("raises ArcgisResponseError for JSON without features", async () => {
    const error = await answer(async () => Response.json({}));

    assertEquals(error instanceof ArcgisResponseError, true);
  });
});
