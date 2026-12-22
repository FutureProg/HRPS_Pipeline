# Software factory

How an issue becomes a merged PR here. It is a copy of the dashboard repo's factory, without
auto-merge: `main` deploys the production pipeline, so Nick merges every PR.

| Step      | Where                                            | What happens                                                                      |
| --------- | ------------------------------------------------ | --------------------------------------------------------------------------------- |
| 1. Spec   | Issue                                            | The issue gets a type (Bug, Feature or Task) and a spec. Nick approves it.        |
| 2. Build  | `claude-build.yml`                               | The `ready-for-agent` label starts Claude, which works test-first and opens a PR. |
| 3. Verify | `ci.yml`, `integration.yml`, `claude-review.yml` | Checks run and Claude reviews.                                                    |
| 4. Merge  | Nick                                             | Nick reads the review and merges.                                                 |

- **Review lanes:** `lane: quick-look` or `lane: deep-review` (database writes, the HTTP
  endpoint, config, dependencies, workflows, these instructions, or 600+ lines). Plain rules in
  `.github/scripts/pr-lane-rules.sh` come first; Haiku may only make the lane stricter.
- **Fixes:** on Claude's own PRs, "Needs changes" starts up to 2 fix rounds, then
  `ready-for-human`.
- **Questions:** lines starting "**Question for Nick:**" add `needs-info`. Nick answers, then
  removes the label, which resumes fixing.
- **`@claude`:** works in PR comments and reviews, from Nick only (`claude-mention.yml`).
- **Labels:** `labels.yml` creates them.
- **Limits:** everything runs on Nick's Claude subscription. One build at a time.
