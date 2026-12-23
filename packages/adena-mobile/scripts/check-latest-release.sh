#!/usr/bin/env bash
# Passes only when TAG is the newest mobile release on GitHub right now, so an older version never replaces a newer
# one in the stores. [Mobile] Publish runs it before the approval and again right before each submission.
set -euo pipefail

: "${TAG:?}" "${GITHUB_REPOSITORY:?}"

# From the API, not the checkout: a release may have been tagged while the run waited for approval.
refs=$(gh api "repos/$GITHUB_REPOSITORY/git/matching-refs/tags/adena-wallet/mobile-v" --paginate --jq '.[].ref')
latest=$(sed -nE 's#^refs/tags/adena-wallet/mobile-v([0-9]+\.[0-9]+\.[0-9]+)$#\1#p' <<< "$refs" | sort -V | tail -1)
if [ "$TAG" != "adena-wallet/mobile-v$latest" ]; then
  echo "::error::$TAG is not the newest mobile release (${latest:-none})"
  exit 1
fi
echo "$TAG is the newest mobile release"
