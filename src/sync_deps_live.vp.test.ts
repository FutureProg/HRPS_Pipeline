import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { Effect, Fiber } from "effect";
import { beforeEach, vi } from "vite-plus/test";

// Sentry's wrapper needs workerd, and the database is stood in for by a connection that counts how
// many times it was closed.
vi.mock("@sentry/cloudflare", () => ({
  startSpan: (_options: unknown, fn: () => unknown) => fn(),
}));
const ended = vi.fn(() => Promise.resolve());
const created = vi.fn();
vi.mock("./db/client.ts", () => ({
  createDb: (...args: unknown[]) => {
    created(...args);
    return { $client: { end: ended } };
  },
  getLatestDate: () => Promise.resolve(null),
  upsertRows: () => Promise.resolve(),
}));

const { syncDepsLive } = await import("./sync_deps_live.ts");
const { SyncDeps } = await import("./sync_job.ts");

const useDeps = Effect.gen(function* () {
  yield* SyncDeps;
});

describe("syncDepsLive", () => {
  beforeEach(() => {
    ended.mockClear();
    created.mockClear();
  });

  it("opens the connection when a run starts, not when the layer is made", async () => {
    syncDepsLive("postgres://example");

    assertEquals(created.mock.calls.length, 0);
  });

  it("opens one connection per run and closes it when the run finishes", async () => {
    const layer = syncDepsLive("postgres://example");

    await Effect.runPromise(Effect.provide(useDeps, layer));
    await Effect.runPromise(Effect.provide(useDeps, layer));

    assertEquals(created.mock.calls.length, 2);
    assertEquals(ended.mock.calls.length, 2);
  });

  it("closes the connection when the run fails", async () => {
    const failing = Effect.andThen(useDeps, Effect.fail("boom"));

    await Effect.runPromise(Effect.flip(Effect.provide(failing, syncDepsLive("postgres://x"))));

    assertEquals(ended.mock.calls.length, 1);
  });

  it("closes the connection when the run is interrupted", async () => {
    const forever = Effect.andThen(useDeps, Effect.never);

    await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(
          Effect.provide(forever, syncDepsLive("postgres://x")),
        );
        yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 10)));
        yield* Fiber.interrupt(fiber);
      }),
    );

    assertEquals(ended.mock.calls.length, 1);
  });

  it("connects without TLS, through Hyperdrive, with a small pool", async () => {
    await Effect.runPromise(Effect.provide(useDeps, syncDepsLive("postgres://example")));

    assertEquals(created.mock.calls[0], [
      "postgres://example",
      { ssl: false, max: 5, fetchTypes: false },
    ]);
  });
});
