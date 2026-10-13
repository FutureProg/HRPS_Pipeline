import { assertEquals, assertRejects } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { captureAndRethrow, type ErrorReporter } from "./capture_errors.ts";

function fakeReporter() {
  const calls: string[] = [];
  const captured: unknown[] = [];
  const reporter: ErrorReporter = {
    captureException(error) {
      calls.push("capture");
      captured.push(error);
    },
    flush(_timeoutMs) {
      calls.push("flush");
      return Promise.resolve(true);
    },
  };
  return { reporter, calls, captured };
}

describe("captureAndRethrow", () => {
  it("returns the result without reporting when fn succeeds", async () => {
    const { reporter, calls } = fakeReporter();

    const result = await captureAndRethrow(reporter, () => Promise.resolve(42));

    assertEquals(result, 42);
    assertEquals(calls, []);
  });

  it("captures, flushes, then rethrows the original error", async () => {
    const { reporter, calls, captured } = fakeReporter();
    const boom = new Error("boom");

    await assertRejects(
      () => captureAndRethrow(reporter, () => Promise.reject(boom)),
      Error,
      "boom",
    );

    assertEquals(captured, [boom]);
    assertEquals(calls, ["capture", "flush"]);
  });
});
