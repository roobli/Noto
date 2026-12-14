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

capacity=0
other=0
while read -r id conclusion name; do
  [ -n "${id:-}" ] || continue
  why="failed"
  if [ "$conclusion" = cancelled ] &&
    gh api "repos/$repo/check-runs/$id/annotations" --jq '.[].message' 2>/dev/null |
      grep -q 'not acquired by Runner'; then
    why="no runner"
    capacity=$((capacity + 1))
  else
    other=$((other + 1))
  fi
  echo "$why: $name ($conclusion)"
done < <(gh api --paginate "repos/$repo/actions/runs/$run/jobs?per_page=100" --jq '
  .jobs[]
  | select(.name | endswith("CI passed") | not)
  | select(.conclusion == "failure" or .conclusion == "cancelled" or .conclusion == "timed_out")
  | "\(.id) \(.conclusion) \(.name)"')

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
