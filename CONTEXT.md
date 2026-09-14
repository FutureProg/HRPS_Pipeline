# HRPS Data Pipeline

Fetches traffic-related incident records from the Halton Regional Police Service
(HRPS) ArcGIS Crime Map feature service and syncs them into the
`safe_streets_halton.hrps_data` table, which powers a separate reporting
dashboard.

## Language

**Incident**: A single traffic-related record from the HRPS ArcGIS feature
service (a crash, impaired-driving charge, bicycle theft, etc.), uniquely
identified by its `GlobalID`. _Avoid_: Record, feature, row

**Sync window**: The `[start, end]` date range queried against the ArcGIS
feature service on a given pipeline run. Always re-covers the trailing 7 days
even when the database is already caught up, because HRPS sometimes edits an
incident's fields without bumping its timestamp — re-querying and upserting by
`GlobalID` is how the pipeline catches those in-place edits. _Avoid_: Lookback
period, date range

**Backfill**: A one-time historical import of incident data from a local export
(`crime_map_jan_1_2024.geojson`), used only to originally seed the table. Not
part of the deployed pipeline's ongoing responsibilities — it's a local,
run-once operation, not a production code path. _Avoid_: Seed, bootstrap

**Backfill floor**: 2023-12-01, the earliest date the pipeline will ever fetch,
even under a forced/manual sync. Reflects when this data source's usable records
begin, not a per-environment setting.

**Admin override**: A manually triggered pipeline run with a caller-supplied
date range, invoked over HTTP and gated by a bearer token secret. Distinct from
the routine sync, which runs on its own schedule via `Deno.cron` (not over HTTP)
and computes its own window automatically; the HTTP endpoint itself requires the
same bearer token whether or not an override is given, since it's no longer the
routine sync's trigger. _Avoid_: Manual run, force backfill
