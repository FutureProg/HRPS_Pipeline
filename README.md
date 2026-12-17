# HRPS Data Pipeline

A small Cloudflare Worker (TypeScript) that pulls traffic-related incident data
(crashes, impaired-driving charges, bicycle thefts, etc.) from the Halton
Regional Police Service's public ArcGIS `Crime_Map` feature service and syncs
it into a Postgres table, `safe_streets_halton.hrps_data`.

It's the data-collection counterpart to
[safe-streets-halton-data-dashboard](https://github.com/FutureProg/safe-streets-halton-data-dashboard),
a Next.js app that maps this incident data for the public. This repo doesn't
serve the dashboard's UI or API — it just keeps the underlying data current.

## Architecture flow

```mermaid
flowchart TD
  Cron["Worker cron trigger<br/>daily 18:00 UTC sync"] --> Window["computeSyncWindow<br/>default trailing 7-day window"]
  Admin["Worker fetch handler<br/>admin HTTP trigger"] --> Auth["Check admin secret"]
  Auth --> Override{"Date override params?"}
  Override -- No --> Window
  Override -- Yes --> Clamp["Clamp requested range<br/>to 2023-12-01 floor"]
  Window --> Query["Build ArcGIS query params"]
  Clamp --> Query
  Query --> Fetch["Fetch paginated ArcGIS features"]
  Fetch --> Validate["Validate + normalize features<br/>into HrpsRow"]
  Validate --> Upsert["Upsert rows into Postgres<br/>safe_streets_halton.hrps_data"]
```

## How it works

1. **Fetch** — `buildArcgisQueryParams` (`src/arcgis_query.ts`) builds a
   filtered, paginated query against the ArcGIS `Crime_Map` FeatureServer,
   restricted to traffic-related incident descriptions within a date window.
   `fetchAllFeatures` (`src/arcgis_fetch.ts`) pages through results (ArcGIS
   caps each response and sets `exceededTransferLimit` when more remain),
   pausing 2s between pages. Each request gets 20s, and a network error, a timeout, HTTP 429 or 5xx
   (also when ArcGIS reports it inside a 200 body) is retried up to 3 times with backoff of about
   1s, 2s and 4s, using [Effect](https://effect.website). Other failures are not retried.
2. **Validate** — each raw feature's attributes are parsed with
   [Valibot](https://valibot.dev) in `src/map_feature.ts`, which also
   normalizes fields (e.g. parsing lat/long strings to numbers) into an
   `HrpsRow`. A record that doesn't match the expected shape throws rather
   than silently getting written.
3. **Upsert** — `upsertRows` (`src/db/client.ts`) writes rows to Postgres via
   Drizzle ORM, upserting on the ArcGIS `GlobalID` (a unique constraint on
   `hrps_data`). Every column except `globalId` is refreshed on conflict, so a
   re-synced record fully overwrites the previous one.

### Sync window logic

Every run computes a `[startDate, endDate]` window to query
(`src/sync_window.ts`):

- If the DB is already caught up (within the last 7 days), it re-fetches just
  the **trailing 7 days**, even though those records were already synced.
  This is deliberate: HRPS can edit an incident's fields (e.g. correcting a
  description) without bumping any timestamp the API exposes, so the only way
  to catch a silent edit is to re-query and re-upsert recent records by
  `GlobalID`.
- If the DB has fallen behind by more than 7 days, it catches up from the
  latest synced date instead, capped at **365 days** per run so a long outage
  doesn't trigger one enormous query.
- A hard **backfill floor** of 2023-12-01 (the earliest usable data) is always
  applied, regardless of the computed window.

### Cron + admin endpoint

`src/worker.ts` has two entry points:

- `scheduled()` — the daily sync, cron `0 18 * * *` UTC. It runs before
  open-data-sync's 19:00 UTC refresh, which reads `hrps_data`. A run that fails throws, so Workers
  Issues records it; errors are never swallowed.
- `fetch()` — an HTTP handler for manual and backfill runs, gated by a bearer token
  (`PIPELINE_ADMIN_SECRET`, checked in `src/http_handler_helpers.ts`). With no secret configured it
  answers 503. With no query params it runs the same sync-window logic as the cron job; with
  `start_date` / `end_date` (YYYY-MM-DD) it runs an admin override for that range, still clamped to
  the backfill floor. A failed run answers 500 with the error chain, including the Postgres reason.

Both go through `src/sync_job.ts`, which fetches in 30-day slices, oldest first, and stores each
slice before starting the next. A run stops before it would exceed 44 ArcGIS requests, retries included
(the Workers Free plan allows 50 subrequests per invocation). If the answer has `"truncated": true`, call again
with `start_date` set to `completedThrough`.

## Tech stack

- **Runtime**: [Cloudflare Workers](https://workers.cloudflare.com), built and deployed by Workers Builds
  from `main` (the `cf` CLI; see `cloudflare.config.ts`)
- **Database**: Postgres through a Hyperdrive binding (`HYPERDRIVE`). The Hyperdrive config holds the
  database CA and a writer user, so the client itself connects without TLS.
- **DB access**: [Drizzle ORM](https://orm.drizzle.team) (`drizzle-orm/postgres-js`)
- **Validation**: [Valibot](https://valibot.dev)
- **Retries, timeouts and the sync program**: [Effect](https://effect.website) 4
- **Observability**: Workers Logs and Issues, plus [Sentry](https://sentry.io) (`@sentry/cloudflare`) for
  now. See [`adrs/001-observability-service.md`](adrs/001-observability-service.md). Tracing is moving to
  Effect spans in Cloudflare's tracing (`CloudflareTracer` from `@effect/platform-cloudflare`, a spike),
  after which Sentry goes. `observability.traces` is enabled in `cloudflare.config.ts`, so Cloudflare
  records them (stored traces count toward Observability billing).
- **Tooling**: Vite+ (`vp`) and pnpm
- **Testing**: Vitest through `vp test`, [Testcontainers](https://testcontainers.com) for DB integration tests

The pipeline was originally written in Python against MySQL, then rewritten in Deno/TypeScript on
Postgres, and moved to Cloudflare Workers in December 2026 (see `db-migration/` for the one-off
MySQL to Postgres migration script).

## Running locally

```sh
pnpm install
pnpm exec vp test run                  # unit tests
pnpm exec vp test run --config vite.integration.config.ts   # DB integration tests (needs Docker)
pnpm run test:workers                  # tests inside workerd
pnpm exec vp check                     # format, lint, type check
pnpm exec cf build                     # bundle the Worker
pnpm exec cf deploy                    # needs HYPERDRIVE_ID; Workers Builds normally deploys
```

## Configuration

| Name                    | Kind     | Description                                                                                                               |
| ----------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------- |
| `HYPERDRIVE`            | binding  | Hyperdrive config for the Postgres database (`HYPERDRIVE_ID` is read from the environment when building, never committed) |
| `PIPELINE_ADMIN_SECRET` | secret   | Bearer token for the admin endpoint. Without it the endpoint answers 503                                                  |
| `SENTRY_DSN`            | secret   | Sentry DSN for logging and tracing                                                                                        |
| `SENTRY_ENVIRONMENT`    | variable | Optional, defaults to `production`                                                                                        |

`.env.schema` still describes the variables used by `db-migration/` and the integration tests.

## Testing

Unit tests (`src/**/*.test.ts`) cover the pure logic — sync window computation, date slicing,
ArcGIS query building, feature-to-row mapping, admin auth and override parsing, and the sliced sync
with its page budget — without touching a real database or network. Tests written for Deno's runner
import `@std/testing/bdd` and `@std/assert`, which `test-shims/` maps onto Vitest.

`src/db/client.integration.test.ts` runs the upsert against a real Postgres (Testcontainers, or
`TEST_DATABASE_URL`) and is excluded from the default test run since it needs a database.
