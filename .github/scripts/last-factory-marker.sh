#!/usr/bin/env bash
# Reads an issue's comments (JSON array) on stdin and prints the newest factory marker
# that github-actions[bot] left, like "held-waiting", or nothing if there is none.
# Only the workflow's own comments count, because anyone can comment on a public repo.
# Markers are hidden in the comment as <!-- factory:held-waiting -->.
set -euo pipefail

jq -r '
  [ .[]
    | select(.user.login == "github-actions[bot]")
    | (.body | capture("^<!-- factory:(?<m>[a-z-]+) -->") // empty).m
  ] | last // empty
'
