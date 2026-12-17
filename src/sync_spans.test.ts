import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { Effect, type Exit, Tracer } from "effect";
import { runOverrideSync, type SyncDeps } from "./sync_job.ts";
import { runWithTestClock } from "./testing/run_with_test_clock.ts";

interface Recorded {
  name: string;
  parent: string | null;
  attributes: Record<string, unknown>;
  ended: boolean;
}

class RecordedSpan extends Tracer.NativeSpan {
  constructor(
    options: ConstructorParameters<typeof Tracer.NativeSpan>[0],
    readonly recorded: Recorded,
  ) {
    super(options);
  }
  override attribute(key: string, value: unknown): void {
    super.attribute(key, value);
    this.recorded.attributes[key] = value;
  }
  override end(endTime: bigint, exit: Exit.Exit<unknown, unknown>): void {
    super.end(endTime, exit);
    this.recorded.ended = true;
  }
}

/** An Effect tracer that records each span's name, parent and attributes. */
function recordingTracer() {
  const spans: Recorded[] = [];
  const tracer = Tracer.make({
    span(options) {
      const parent = options.parent._tag === "Some" ? options.parent.value : undefined;
      const recorded: Recorded = {
        name: options.name,
        parent: parent instanceof RecordedSpan ? parent.recorded.name : null,
        attributes: {},
        ended: false,
      };
      spans.push(recorded);
      return new RecordedSpan(options, recorded);
    },
  });
  return { tracer, spans };
}

const run = <A, E>(effect: Effect.Effect<A, E>, tracer: Tracer.Tracer) =>
  runWithTestClock(Effect.withTracer(effect, tracer));

describe("sync spans", () => {
  it("wraps the fetch, validate and upsert steps under one sync span", async () => {
    const { tracer, spans } = recordingTracer();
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
      tracer,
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
