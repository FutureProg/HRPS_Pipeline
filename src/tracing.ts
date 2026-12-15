/**
 * SPIKE: sends Effect spans to Cloudflare's own tracing, which can show them in the dashboard or
 * export them over OpenTelemetry. Cloudflare records nothing until traces are enabled for the
 * Worker (`observability.traces` in cloudflare.config.ts, not set yet), so until then this has no
 * visible effect and Sentry stays the place to look.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { Cause, Context, Exit, Tracer } from "effect";

/** Runs a function inside the async context captured when a span was opened. */
type RunInContext = <X>(fn: () => X) => X;

const evaluate = "~effect/Effect/evaluate";

const unchanged: RunInContext = (fn) => fn();

/**
 * A normal Effect span that also opens and ends a Cloudflare span. `run` re-enters the async
 * context in which that Cloudflare span is the active one, which is how Cloudflare decides the
 * parent of anything started later (our child spans, and its automatic `fetch` spans).
 */
class CloudflareSpan extends Tracer.NativeSpan {
  constructor(
    options: ConstructorParameters<typeof Tracer.NativeSpan>[0],
    private readonly cloudflare: Span,
    readonly run: RunInContext,
  ) {
    super(options);
  }

  override attribute(key: string, value: unknown): void {
    super.attribute(key, value);
    const simple = ["string", "number", "boolean"].includes(typeof value);
    this.cloudflare.setAttribute(key, simple ? (value as string) : String(value));
  }

  override end(endTime: bigint, exit: Exit.Exit<unknown, unknown>): void {
    super.end(endTime, exit);
    if (Exit.isFailure(exit)) {
      const error = Cause.squash(exit.cause);
      this.cloudflare.setAttribute("error", error instanceof Error ? error.name : String(error));
    }
    this.cloudflare.end();
  }
}

/** `tracing` is `ctx.tracing` from the handler. */
export function cloudflareTracer(tracing: Tracing): Tracer.Tracer {
  return Tracer.make({
    span(options) {
      const parent = options.parent._tag === "Some" ? options.parent.value : undefined;
      const open = () =>
        tracing.startActiveSpan(options.name, (span) => {
          // With tracing off, skip the context switching: it would cost CPU for nothing.
          const run = span.isTraced ? (AsyncLocalStorage.snapshot() as RunInContext) : unchanged;
          return new CloudflareSpan(options, span, run);
        });
      return parent instanceof CloudflareSpan ? parent.run(open) : open();
    },
    context(primitive, fiber) {
      const span = Context.getOrUndefined(fiber.context, Tracer.ParentSpan);
      const step = () => primitive[evaluate](fiber);
      return span instanceof CloudflareSpan ? span.run(step) : step();
    },
  });
}
