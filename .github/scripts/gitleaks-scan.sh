#!/usr/bin/env bash
# Scans the commits a push or pull request adds for secrets. gitleaks reports a git error
# as "0 commits scanned" and exits 0, so this counts the commits itself first and fails unless gitleaks read every one.
# Environment: GITLEAKS (the binary), EVENT, BEFORE, PR_BASE, PR_HEAD, GITHUB_SHA, GITHUB_REF_NAME, RUNNER_TEMP.
set -euo pipefail

if [ "$EVENT" = pull_request ]; then
  range="$PR_BASE..$PR_HEAD"
elif [ -n "$BEFORE" ] && [ "$BEFORE" != 0000000000000000000000000000000000000000 ] &&
  git cat-file -e "$BEFORE^{commit}" 2>/dev/null; then
  range="$BEFORE..$GITHUB_SHA"
else
  # A new or rewritten branch: the commits on it that no other branch has (all of them on a first push).
  others=$(git for-each-ref --format='%(refname)' refs/remotes/origin |
    grep -vx -e "refs/remotes/origin/$GITHUB_REF_NAME" -e refs/remotes/origin/HEAD |
    paste -sd ' ' - || true)
  range="$GITHUB_SHA${others:+ --not $others}"
fi

# The range may be several git log arguments, so it is split on purpose. A range git can't read fails here.
# shellcheck disable=SC2086
expected=$(git rev-list --count $range)
echo "Scanning $expected commit(s): $range"

log="${RUNNER_TEMP:-/tmp}/gitleaks.log"
"$GITLEAKS" git --log-opts="$range" --redact --no-banner --verbose . 2>&1 | tee "$log"

scanned=$(sed 's/\x1b\[[0-9;]*m//g' "$log" | grep -oE '[0-9]+ commits scanned' | grep -oE '^[0-9]+' || echo none)
if [ "$scanned" != "$expected" ]; then
  echo "::error::gitleaks scanned $scanned of $expected commits, so the scan is not trusted"
  exit 1
fi
