#!/usr/bin/env bash
# Table tests for the software factory's shell scripts. Run: .github/scripts/tests/run.sh
set -uo pipefail
cd "$(dirname "$0")/.."

fails=0
check() { # check <name> <expected lane> <files on stdin>
  got=$(printf '%b' "$3" | PR_AUTHOR="${4:-FutureProg}" SAME_REPO="${5:-true}" ./pr-lane-rules.sh)
  if [[ "$got" == *"lane=$2"* ]]; then
    echo "ok   $1"
  else
    echo "FAIL $1: expected $2, got: $got"
    fails=$((fails + 1))
  fi
}

check "small docs change auto-merges" auto-merge 'README.md\t10\n'
check "tests from Claude's build auto-merge" auto-merge 'src/slices.test.ts\t10\n' 'claude[bot]'
check "docs from someone else are a quick look" quick-look 'README.md\t10\n' stranger
check "docs from a fork are a quick look" quick-look 'README.md\t10\n' FutureProg false
check "long docs change is a quick look" quick-look 'README.md\t150\n'
check "database tests are deep review" deep-review 'src/db/client.integration.test.ts\t2\n'
check "a removed test is a quick look" quick-look 'src/slices.test.ts\t40\tremoved\n'
check "code renamed to docs is a quick look" quick-look 'notes.md\t0\trenamed\nsrc/slices.ts\t0\trenamed\n'
check "risky file renamed away is deep review" deep-review 'notes.md\t0\trenamed\nsrc/worker.ts\t0\trenamed\n'
check "domain docs are deep review" deep-review 'CONTEXT.md\t2\n'
check "nested agent instructions are deep review" deep-review 'src/CLAUDE.md\t2\n'
check "small app change is a quick look" quick-look 'src/slices.ts\t20\n'
check "database code is deep review" deep-review 'src/db/client.ts\t2\n'
check "admin auth is deep review" deep-review 'src/http_handler_helpers.ts\t2\n'
check "workflow change is deep review" deep-review '.github/workflows/ci.yml\t1\n'
check "factory script change is deep review" deep-review '.github/scripts/pr-lane-rules.sh\t3\n'
check ".github markdown is deep review, not docs" deep-review '.github/pull_request_template.md\t3\n'
check "dependency change is deep review" deep-review 'package.json\t2\n'
check "one risky file is enough" deep-review 'README.md\t1\ncloudflare.config.ts\t1\n'
check "large change is deep review" deep-review 'src/slices.ts\t600\n'

if [ "$fails" -gt 0 ]; then echo "$fails failed"; exit 1; fi
echo "All passed"
