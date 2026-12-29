# Software factory

How an issue becomes a merged PR here. It is a copy of the dashboard repo's factory.
`main` deploys the production pipeline.

| Step      | Where                                            | What happens                                                                      |
| --------- | ------------------------------------------------ | --------------------------------------------------------------------------------- |
| 1. Spec   | Issue                                            | The issue gets a type (Bug, Feature or Task) and a spec. Nick approves it.        |
| 2. Build  | `claude-build.yml`                               | The `ready-for-agent` label starts Claude, which works test-first and opens a PR. |
| 3. Verify | `ci.yml`, `integration.yml`, `claude-review.yml` | Checks run and Claude reviews.                                                    |
| 4. Merge  | Nick                                             | Low-risk PRs merge themselves; Nick merges the rest.                              |

- **Auto-merge:** `lane: auto-merge` is docs or tests only, under 150 lines, from Nick or
  Claude's build. It merges when the review says "Looks good" and the required checks pass. If
  it removes or renames a file that isn't Markdown, the review also has to say why that's safe.
  It stays off until a ruleset on `main` requires status checks.
- **Other lanes:** `lane: quick-look` or `lane: deep-review` (database writes, the HTTP
  endpoint, config, dependencies, workflows, these instructions, or 600+ lines). Plain rules come first,
  using the path lists in `.github/factory/`; Haiku may only make the lane stricter.
- **`.github/` edits:** Claude's builds and fix rounds may edit files under `.github/`, but those PRs
  always land in Deep review, so they never auto-merge. The Claude GitHub App has no permission to
  push under `.github/workflows/`, so for a workflow change Claude puts the exact change in the PR
  description and Nick applies it.
- **Safety:** builds run only for issues Nick labelled, whoever wrote them, and push only to
  their own branch. If someone else edits the title or text after the label, the build stops
  until Nick removes and re-adds it. Claude builds from a saved copy of the approved issue and
  reads only comments by Nick and the factory's bots. Review and fix skip forks. Actions and plugins are pinned to commits, and shared
  workflows from `FutureProg/software-factory` to a released version; Dependabot proposes
  updates.
- **Fixes:** on Claude's own PRs, "Needs changes" starts up to 2 fix rounds, then
  `ready-for-human`.
- **Questions:** lines starting "**Question for Nick:**" add `needs-info`. Nick answers, then
  removes the label, which resumes fixing.
- **`@claude`:** works in PR comments and reviews, from Nick only (`claude-mention.yml`).
- **Blocked issues:** `ready-for-agent` on an issue with open "blocked by" issues holds the
  build (a "Waiting on #N" comment; the label stays on). `claude-unblock.yml` re-adds the label
  as the Claude app once every blocker is closed as completed. It runs when an issue closes,
  when a build finishes, daily at 14:17 UTC and by hand, and releases one issue at a time when no
  build is running, so a chain builds in order. A blocker closed as "not planned" or a duplicate
  keeps it held and tags Nick once. Only `github-actions[bot]` notes count.
- **Labels:** `labels.yml` creates them.
- **Limits:** everything runs on Nick's Claude subscription. One build at a time.
