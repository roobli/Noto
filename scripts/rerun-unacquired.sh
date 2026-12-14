#!/usr/bin/env bash
# Rerun a CI run whose only failures are jobs GitHub never gave a runner.
#
# Such a job ends "cancelled" before any step ran, and its check run carries
# the annotation "The job was not acquired by Runner ... after multiple
# attempts". If every failed or cancelled job in the run is one of those, the
# run is red for queueing, not for a test, and the failed jobs are run again
# (which also runs `CI passed` again). If any job failed for another reason,
# the run is left as it is: rerunning would also rerun that failure and could
# hide a flaky test behind a green second attempt.
#
# Usage: rerun-unacquired.sh OWNER/REPO RUN_ID   (DRY_RUN=1 only prints)
set -euo pipefail
repo="$1"
run="$2"

# Ask GitHub, up to three times. An answer that never comes ends the script
# with an error: read as "no annotation" it would pass for a real failure, and
# read as "no jobs" for a run with nothing to do.
ask() {
  local try answer
  for try in 1 2 3; do
    if answer=$(gh api "$@"); then
      printf '%s\n' "$answer"
      return 0
    fi
    [ "$try" = 3 ] || sleep "${RETRY_WAIT:-5}"
  done
  echo "::error::GitHub did not answer: $1" >&2
  return 1
}

jobs=$(ask "repos/$repo/actions/runs/$run/jobs?per_page=100" --paginate --jq '
  .jobs[]
  | select(.name | endswith("CI passed") | not)
  | select(.conclusion == "failure" or .conclusion == "cancelled" or .conclusion == "timed_out")
  | "\(.id) \(.conclusion) \(.name)"')

capacity=0
other=0
while read -r id conclusion name; do
  [ -n "${id:-}" ] || continue
  notes=""
  if [ "$conclusion" = cancelled ]; then
    notes=$(ask "repos/$repo/check-runs/$id/annotations" --jq '.[].message')
  fi
  case "$notes" in
    *"not acquired by Runner"*) why="no runner"; capacity=$((capacity + 1)) ;;
    *) why="failed"; other=$((other + 1)) ;;
  esac
  echo "$why: $name ($conclusion)"
done <<< "$jobs"

if [ "$capacity" -eq 0 ]; then
  echo "No job went without a runner; nothing to rerun."
  exit 0
fi
if [ "$other" -gt 0 ]; then
  echo "$other job(s) failed for another reason; leaving the run as it is."
  exit 0
fi
echo "Every failure was a job without a runner; running them again."
if [ "${DRY_RUN:-}" = 1 ]; then
  echo "(dry run) would POST repos/$repo/actions/runs/$run/rerun-failed-jobs"
else
  gh api --method POST "repos/$repo/actions/runs/$run/rerun-failed-jobs" --silent
fi
