# HRPS Data Pipeline

A small Deno/TypeScript backend that pulls traffic-related incident data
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
  Cron["Deno.cron<br/>daily production sync"] --> Window["computeSyncWindow<br/>default trailing 7-day window"]
  Admin["Deno.serve<br/>admin HTTP trigger"] --> Auth["Check admin secret"]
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
   pausing 2s between pages.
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

`main.ts` sets up two entry points:

- `Deno.cron("hrps-daily-sync", "0 18 * * *", ...)` — the scheduled daily
  sync. It only actually runs when `DENO_TIMELINE` is `"production"`
  (`src/cron_gate.ts`), since preview/branch deploys on Deno Deploy share the
  same cron trigger but shouldn't sync automatically, and local dev has no
  `DENO_TIMELINE` at all.
- `Deno.serve(...)` — an HTTP handler for manual/backfill runs, gated by a
  bearer token (`PIPELINE_ADMIN_SECRET`, checked in
  `src/http_handler_helpers.ts`). With no query params it just runs the same
  sync-window logic as the cron job; with `start_date`/`end_date` query
  params it runs an admin override for that explicit range (still clamped to
  the backfill floor). This is also how a sync is triggered outside of
  production, since the cron job won't fire there.

## Tech stack

- **Runtime**: [Deno](https://deno.com), deployed on Deno Deploy
- **DB access**: [Drizzle ORM](https://orm.drizzle.team) (`drizzle-orm/postgres-js`) against Postgres
- **Validation**: [Valibot](https://valibot.dev)
- **Observability**: [Sentry](https://sentry.io) (`@sentry/deno`) for structured logging and tracing — see
  [`adrs/001-observability-service.md`](adrs/001-observability-service.md) for why Sentry was chosen over Datadog (cost)
- **Testing**: [`@std/testing/bdd`](https://jsr.io/@std/testing) for unit tests, [Testcontainers](https://testcontainers.com) for DB integration tests

The pipeline was originally written in Python against MySQL; it's since been
rewritten to Deno/TypeScript and migrated to Postgres (see `db-migration/` for
the one-off MySQL → Postgres migration script and Drizzle Kit migrations).

## Running locally

Requires [Deno](https://deno.com) and [varlock](https://varlock.dev) (used to
load env vars for local dev — see `.env.schema`).

```sh
deno task dev    # runs main.ts locally via varlock, with cron enabled
deno task test   # unit tests (excludes *.integration.test.ts)
deno task test:integration   # Testcontainers-backed DB integration tests (needs Docker)
```

`deno task prod` runs the same entrypoint without varlock, for the deployed
environment.

## Environment variables

Defined in [`.env.schema`](.env.schema):

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | Yes | Postgres connection URL the pipeline writes to |
| `PIPELINE_ADMIN_SECRET` | No | Bearer token required to call the admin HTTP endpoint |
| `SENTRY_DSN` | No | Sentry DSN for logging/tracing |
| `OLD_DATABASE_URL` | No | URL for the deprecated MySQL database, used only by the one-off migration script in `db-migration/` |

## Testing

Unit tests (`src/**/*.test.ts`) use `@std/testing/bdd` and cover the pure
logic — sync window computation, date clamping, cron gating, ArcGIS query
building, feature-to-row mapping, and admin auth/override parsing — without
touching a real database or network.

`src/db/client.integration.test.ts` spins up a real Postgres instance via
Testcontainers to exercise `upsertRows`/`getLatestDate` against the actual
schema, and is excluded from the default `test` task since it needs Docker.

## Cloudflare Worker (migration in progress)

This repo is moving from Deno Deploy to a Cloudflare Worker. Until cutover both exist side by
side on the `chore/cloudflare-migration` branch: `main.ts` is the Deno entry and `src/worker.ts`
is the Worker entry, sharing the modules under `src/`.

```sh
pnpm install
pnpm exec vp test run        # unit tests (also runs the Deno-style tests via test-shims/)
pnpm exec vp check           # format, lint, type check
pnpm exec cf build           # bundle the Worker
pnpm exec cf deploy          # deploy (needs HYPERDRIVE_ID, see cloudflare.config.ts)
```

- Cron: `0 18 * * *` UTC, same as before. It runs before open-data-sync's 19:00 UTC refresh.
- Database: a Hyperdrive binding (`HYPERDRIVE`); the Hyperdrive config holds the CA and a writer user.
- Secrets (set after the first deploy): `PIPELINE_ADMIN_SECRET` for the admin endpoint, `SENTRY_DSN`.
  With no admin secret set the endpoint answers 503.
- Admin endpoint: `GET /?start_date=YYYY-MM-DD&end_date=YYYY-MM-DD` with `Authorization: Bearer <secret>`.
  Ranges are fetched in 30-day slices, oldest first, and a run stops before it would exceed
  50 subrequests (the Workers Free limit). If the answer has `"truncated": true`, call again with
  `start_date` set to `completedThrough`.
- Observability: Workers Logs and Issues are on. Errors are never swallowed. Sentry stays on through
  the move and is replaced by Effect tracing in a later phase.
