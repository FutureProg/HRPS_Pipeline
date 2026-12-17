import { describe, expect, it, vi } from "vite-plus/test";

// Sentry's wrapper needs workerd; here the handler is exercised directly.
vi.mock("@sentry/cloudflare", () => ({
  withSentry: (_options: unknown, handler: unknown) => handler,
  withMonitor: (_name: string, fn: () => unknown) => fn(),
  startSpan: (_options: unknown, fn: () => unknown) => fn(),
  logger: { info() {}, warn() {}, error() {} },
}));

// The Cloudflare tracer imports `cloudflare:workers`, which only exists in workerd; the real one
// is covered by the workerd tests.
vi.mock("@effect/platform-cloudflare", async () => ({
  CloudflareTracer: { layer: (await import("effect/Layer")).empty },
}));

const module = await import("./worker.ts");
type Env = import("./worker.ts").Env;
// withSentry is mocked to return the handler itself.
const worker = module.default as unknown as Required<ExportedHandler<Env>>;

const env = (extra: Partial<Env> = {}): Env => ({
  HYPERDRIVE: { connectionString: "postgres://example" },
  ...extra,
});
const call = (request: Request, e: Env) => worker.fetch(request as never, e, {} as never);

describe("admin endpoint", () => {
  it("refuses everything when no secret is configured", async () => {
    // "Bearer undefined" must not authenticate.
    const response = await call(
      new Request("https://x/", { headers: { Authorization: "Bearer undefined" } }),
      env(),
    );
    expect(response.status).toBe(503);
  });

  it("rejects a wrong token", async () => {
    const response = await call(
      new Request("https://x/", { headers: { Authorization: "Bearer nope" } }),
      env({ PIPELINE_ADMIN_SECRET: "s3cret" }),
    );
    expect(response.status).toBe(401);
  });

  it("rejects an unparseable date override", async () => {
    const response = await call(
      new Request("https://x/?start_date=soon&end_date=2026-01-01", {
        headers: { Authorization: "Bearer s3cret" },
      }),
      env({ PIPELINE_ADMIN_SECRET: "s3cret" }),
    );
    expect(response.status).toBe(400);
  });
});

describe("scheduled", () => {
  it("fails loudly for a schedule nobody registered", async () => {
    let thrown: unknown;
    try {
      await worker.scheduled({ cron: "* * * * *" } as never, env(), {} as never);
    } catch (error) {
      thrown = error;
    }
    expect((thrown as Error).message).toContain("No job is registered");
  });
});
