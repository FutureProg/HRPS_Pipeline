#!/usr/bin/env bash
# Plain-rule PR classifier (software factory).
#
# Reads the PR's changed files on stdin, one per line as "<path><TAB><lines changed><TAB><status>"
# (a renamed file is listed under both names),
# and prints two lines:
#   lane=<auto-merge|quick-look|deep-review>
#   reason=<one sentence>
#
# The rules set the most relaxed lane a PR may get. The AI can only make it stricter.
# Env: PR_AUTHOR (login), SAME_REPO ("true" when the head branch is in this repo).
set -euo pipefail

# Paths that always need Nick's close review.
is_deep_path() {
  case "$1" in
    .github/*) return 0 ;;
    package.json | pnpm-lock.yaml | pnpm-workspace.yaml | .npmrc) return 0 ;;
    # What gets written to the database, and the way in over HTTP.
    src/db/* | db-migration/* | src/worker.ts | src/http_handler_helpers.ts | src/sync_deps_live.ts) return 0 ;;
    *.config.ts | tsconfig.json | .env*) return 0 ;;
    # The factory's own instructions.
    CLAUDE.md | */CLAUDE.md | AGENTS.md | */AGENTS.md | CONTEXT.md | adrs/* | .claude/* | docs/agents/*) return 0 ;;
  esac
  return 1
}

# Paths that can't change how the pipeline behaves: docs and tests.
is_low_risk_path() {
  case "$1" in
    *.md | src/*.test.ts) return 0 ;;
  esac
  return 1
}

total=0
files=0
deep=""
all_low_risk=true
while IFS=$'\t' read -r path changes status; do
  [ -z "$path" ] && continue
  files=$((files + 1))
  total=$((total + ${changes:-0}))
  if is_deep_path "$path" && [ -z "$deep" ]; then deep="$path"; fi
  # A removed or renamed file (a lost test, say) is never low risk.
  if ! is_low_risk_path "$path" || [ "$status" = "removed" ] || [ "$status" = "renamed" ]; then
    all_low_risk=false
  fi
done

if [ "$files" -eq 1 ]; then file_word="file"; else file_word="files"; fi

case "${PR_AUTHOR:-}" in
  FutureProg | claude\[bot\]) trusted_author=true ;;
  *) trusted_author=false ;;
esac

if [ -n "$deep" ]; then
  echo "lane=deep-review"
  echo "reason=It changes $deep, which is in a risky area."
elif [ "$total" -ge 600 ]; then
  echo "lane=deep-review"
  echo "reason=It's a large change ($total lines)."
elif $all_low_risk && [ "$total" -lt 150 ] && $trusted_author && [ "${SAME_REPO:-}" = "true" ]; then
  echo "lane=auto-merge"
  echo "reason=Only docs or tests changed ($files $file_word, $total lines)."
else
  echo "lane=quick-look"
  echo "reason=It's a contained change ($files $file_word, $total lines)."
fi
