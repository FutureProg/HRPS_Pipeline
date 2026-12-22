# HRPS pipeline

A Cloudflare Worker (TypeScript, Effect) that syncs Halton police traffic incidents from
ArcGIS into Postgres. `README.md` has the design, `CONTEXT.md` the vocabulary.

- HRPS's ArcGIS only serves the last 365 days. Keeping older data is why this project exists.
- `main` deploys to production (Workers Builds). Never deploy or connect to the production
  database from a build, review or fix run.
- Use pnpm and Vite+ (`vp`). Before pushing: `pnpm run check`, `pnpm run typecheck` and
  `pnpm test`. `pnpm run test:integration` and `pnpm run test:workers` need Postgres; the
  `integration.yml` workflow runs both on every PR.
- Write in plain, friendly Canadian English.

## Dependency changes

Adding or upgrading a dependency is fine when the work needs it, but never quietly.

1. In the PR description, under "Dependency changes", list each package with its old and new
   version.
2. Publish a PR artifact with the reasoning: why it's needed, what else you considered, and
   what it costs (bundle size, maintenance, new install scripts). Write it to
   `dependency-changes.md` (don't commit it), then run
   `gh pr-artifact publish <PR number> --name dependency-changes --body-file dependency-changes.md`.
3. If publishing fails, put the same reasoning in the PR description and say that it failed.

## Agent skills

- **Issue tracker:** GitHub Issues with built-in issue types. See `docs/agents/issue-tracker.md`.
- **Triage labels:** `ready-for-agent` starts a build run. See `docs/agents/triage-labels.md`.
- **Domain docs:** `CONTEXT.md` and `adrs/`. See `docs/agents/domain.md`.
- **Software factory:** how issues become PRs. See `docs/agents/software-factory.md`.
