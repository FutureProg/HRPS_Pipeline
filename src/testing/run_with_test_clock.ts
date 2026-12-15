import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";

/**
 * Runs an Effect on a test clock, moving the clock forward whenever the program is still going,
 * so pauses and backoff take no real time. Real I/O (a test database) still gets the event loop
 * between steps.
 */
export function runWithTestClock<A, E>(effect: Effect.Effect<A, E>): Promise<A> {
  const program = Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(effect);
    while (fiber.pollUnsafe() === undefined) {
      yield* TestClock.adjust("500 millis");
      yield* Effect.promise(() => new Promise((resolve) => setImmediate(resolve)));
    }
    return yield* Fiber.join(fiber);
  });
  return Effect.runPromise(program.pipe(Effect.provide(TestClock.layer())));
}
