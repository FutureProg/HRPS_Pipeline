# Triage Labels

The skills speak in terms of five canonical triage roles. This file maps those roles to the actual label strings used in this repo's issue tracker.

| Label in mattpocock/skills | Label in our tracker | Meaning                                                                                         |
| -------------------------- | -------------------- | ----------------------------------------------------------------------------------------------- |
| `needs-triage`             | `needs-triage`       | Maintainer needs to evaluate this issue                                                         |
| `needs-info`               | `needs-info`         | Waiting on reporter for more information. On a PR: waiting on Nick's answer (see below)         |
| `ready-for-agent`          | `ready-for-agent`    | Fully specified, ready for an AFK agent. **Applying it starts a build run**, so ask Nick first. |
| `ready-for-human`          | `ready-for-human`    | Requires human implementation                                                                   |
| `wontfix`                  | `wontfix`            | Will not be actioned                                                                            |

When a skill mentions a role (e.g. "apply the AFK-ready triage label"), use the corresponding label string from this table.

## Category roles

The `bug` and `enhancement` category roles are **not labels** here. They are GitHub issue types: `bug` is the `Bug` type, `enhancement` is the `Feature` type, and chores, docs and tooling use the `Task` type. See "Issue types" in `docs/agents/issue-tracker.md` for how to set them.

## Other labels

These are managed by `.github/workflows/labels.yml` and aren't triage roles:

- `ai-review`: add to a PR to ask for another Claude review.
- `lane: auto-merge`, `lane: quick-look`, `lane: deep-review`: the review lane a PR is in.
- `ready-for-human` on a PR: Claude's fix rounds didn't settle the review, so the PR waits for Nick.
- `needs-info` on a PR: Claude asked Nick a question in a review comment (a line starting "Question for Nick"), or the review said it needs a person. Claude @mentions him. While it's on, the fix and auto-merge jobs stay off. Nick replies, then removes the label, which starts a fix round that reads his answer and gets a fresh 2 rounds. An `@claude` comment still works with the label on.
