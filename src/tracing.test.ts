import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { Effect } from "effect";
import { AsyncLocalStorage } from "node:async_hooks";
import { runOverrideSync, type SyncDeps } from "./sync_job.ts";
import { runWithTestClock } from "./testing/run_with_test_clock.ts";
import { cloudflareTracer } from "./tracing.ts";

interface Recorded {
  name: string;
  parent: string | null;
  attributes: Record<string, unknown>;
  ended: boolean;
}

/** Stands in for `ctx.tracing`, nesting spans by async context as Cloudflare does. */
function fakeTracing(isTraced = true) {
  const active = new AsyncLocalStorage<Recorded>();
  const spans: Recorded[] = [];
  const tracing = {
    startActiveSpan<T>(name: string, callback: (span: unknown) => T): T {
      const recorded: Recorded = {
        name,
        parent: active.getStore()?.name ?? null,
        attributes: {},
        ended: false,
      };
      spans.push(recorded);
      return active.run(recorded, () =>
        callback({
          isTraced,
          setAttribute: (key: string, value: unknown) => (recorded.attributes[key] = value),
          end: () => (recorded.ended = true),
        }),
      );
    },
  } as unknown as Tracing;
  return { tracing, spans, activeName: () => active.getStore()?.name ?? null };
}

const run = <A, E>(effect: Effect.Effect<A, E>, tracing: Tracing) =>
  runWithTestClock(Effect.withTracer(effect, cloudflareTracer(tracing)));

describe("cloudflareTracer", () => {
  it("keeps a span active across a pause, so later work nests under it", async () => {
    const { tracing, spans, activeName } = fakeTracing();
    const seen: (string | null)[] = [];
    const look = Effect.sync(() => seen.push(activeName()));

    await run(
      Effect.gen(function* () {
        yield* Effect.sleep(1000);
        yield* look;
        yield* Effect.sleep(1000).pipe(Effect.andThen(look), Effect.withSpan("inner"));
        yield* look;
      }).pipe(Effect.withSpan("outer")),
      tracing,
    );

    assertEquals(seen, ["outer", "inner", "outer"]);
    assertEquals(
      spans.map((s) => [s.name, s.parent, s.ended]),
      [
        ["outer", null, true],
        ["inner", "outer", true],
      ],
    );
  });

  it("records the error name on a span that fails", async () => {
    const { tracing, spans } = fakeTracing();

    await run(
      Effect.fail(new TypeError("boom")).pipe(Effect.withSpan("broken"), Effect.ignore),
      tracing,
    );

    assertEquals(spans[0].attributes, { error: "TypeError" });
    assertEquals(spans[0].ended, true);
  });

  it("still ends spans when the runtime is not tracing", async () => {
    const { tracing, spans } = fakeTracing(false);

    await run(Effect.void.pipe(Effect.withSpan("quiet")), tracing);

    assertEquals(spans[0].ended, true);
  });
});

describe("sync spans", () => {
  it("wraps the fetch, validate and upsert steps under one sync span", async () => {
    const { tracing, spans } = fakeTracing();
    const deps: SyncDeps = {
      fetchPage: () => Promise.resolve({ features: [] }),
      upsert: () => Promise.resolve(),
      getLatestDate: () => Promise.resolve(null),
      log: () => {},
      now: () => new Date("2026-06-01T00:00:00Z"),
    };

    await run(
      runOverrideSync(
        "test",
        { startDate: new Date("2026-01-01"), endDate: new Date("2026-01-20") },
        deps,
      ),
      tracing,
    );

    assertEquals(
      spans.map((s) => [s.name, s.parent]),
      [
        ["hrps.sync", null],
        ["hrps.fetch", "hrps.sync"],
        ["arcgis.page", "hrps.fetch"],
        ["hrps.validate", "hrps.sync"],
        ["hrps.upsert", "hrps.sync"],
      ],
    );
    assertEquals(spans.at(-1)!.attributes, { "db.row_count": 0 });
    assertEquals(
      spans.every((s) => s.ended),
      true,
    );
  });
});
