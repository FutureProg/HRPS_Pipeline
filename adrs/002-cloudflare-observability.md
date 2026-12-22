We use Cloudflare's own observability and have removed Sentry. This replaces [001](001-observability-service.md).

The pipeline now runs on Cloudflare Workers, where Workers Logs, Issues and traces cover errors and tracing
without an SDK. Keeping Sentry meant a second place to look and a second dependency in the bundle.

- A failed run throws, which Issues records. A handled failure is logged with `console.error`, which Issues
  also records.
- Alerts come from an Issues automation, set up in the Cloudflare dashboard.
- Nothing alerts on a run that never happens. Sentry's cron monitor did, and we accept losing it.
