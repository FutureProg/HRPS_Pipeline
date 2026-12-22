#!/usr/bin/env bash
# Reads the JSON array from GET /repos/{owner}/{repo}/issues/{n}/dependencies/blocked_by on stdin
# and says whether the issue can be built yet.
#   line 1: clear    every blocker is closed as completed (or there are none)
#           waiting  at least one blocker is still open
#           stuck    none are open, but one was closed without being finished
#                    (not planned or duplicate), so a person has to decide
#   line 2: the blockers behind "waiting" or "stuck", like "#12 #14"
set -euo pipefail

jq -r '
  def open: map(select(.state == "open"));
  def abandoned: map(select(.state == "closed" and ((.state_reason // "completed") != "completed")));
  def refs(list): list | map("#\(.number)") | join(" ");
  if (open | length) > 0 then "waiting\n\(refs(open))"
  elif (abandoned | length) > 0 then "stuck\n\(refs(abandoned))"
  else "clear\n" end
'
