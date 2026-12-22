#!/usr/bin/env bash
# Plain-rule PR classifier (software factory, Phase 3).
#
# Reads the PR's changed files on stdin, one per line as "<path><TAB><lines changed>",
# and prints two lines:
#   lane=<quick-look|deep-review>
#   reason=<one sentence>
#
# The rules set the most relaxed lane a PR may get. The AI can only make it stricter.
set -euo pipefail

# Paths that always need Nick's close review.
is_deep_path() {
  case "$1" in
    .github/*) return 0 ;;
    package.json | pnpm-lock.yaml | pnpm-workspace.yaml | .npmrc) return 0 ;;
    src/db/* | db-migration/*) return 0 ;;
    *.config.ts | *.config.mjs | *.config.cjs | *.config.js | .env* | wrangler.*) return 0 ;;
  esac
  return 1
}

# Paths that can't change how the pipeline behaves: docs and tests.
is_low_risk_path() {
  case "$1" in
    *.md | adrs/*) return 0 ;;
    *.test.ts) return 0 ;;
  esac
  return 1
}

total=0
files=0
deep=""
all_low_risk=true
while IFS=$'\t' read -r path changes; do
  [ -z "$path" ] && continue
  files=$((files + 1))
  total=$((total + ${changes:-0}))
  if is_deep_path "$path" && [ -z "$deep" ]; then deep="$path"; fi
  if ! is_low_risk_path "$path"; then all_low_risk=false; fi
done

if [ "$files" -eq 1 ]; then file_word="file"; else file_word="files"; fi

if [ -n "$deep" ]; then
  echo "lane=deep-review"
  echo "reason=It changes $deep, which is in a risky area."
elif [ "$total" -ge 600 ]; then
  echo "lane=deep-review"
  echo "reason=It's a large change ($total lines)."
else
  echo "lane=quick-look"
  if $all_low_risk; then
    echo "reason=Only docs or tests changed ($files $file_word, $total lines)."
  else
    echo "reason=It changes pipeline code ($files $file_word, $total lines)."
  fi
fi
