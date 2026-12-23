#!/usr/bin/env bash
# Passes only while TAG (a mobile qa or rc tag) may still get store builds: its version is not released, and an rc has
# no published prerelease yet, since that names the builds testers got. Read from GitHub each time, as a store job can
# be re-run alone long after the first check. A failed lookup refuses too.
set -euo pipefail

: "${TAG:?}" "${CHANNEL:?}" "${GITHUB_REPOSITORY:?}"

version="${TAG#adena-wallet/mobile-v}"
version="${version%%-*}"
release="adena-wallet/mobile-v$version"

refs=$(gh api "repos/$GITHUB_REPOSITORY/git/matching-refs/tags/$release" --paginate --jq '.[].ref')
if grep -qxF "refs/tags/$release" <<< "$refs"; then
  echo "::error::$version is already released; run [Mobile] Version Bump first"
  exit 1
fi
if [ "$CHANNEL" = "rc" ]; then
  published=$(gh api "repos/$GITHUB_REPOSITORY/releases" --paginate --jq '.[] | select(.draft == false) | .tag_name')
  if grep -qxF "$TAG" <<< "$published"; then
    echo "::error::$TAG is already built for both stores; push a new rc tag instead"
    exit 1
  fi
fi
echo "$TAG is open for store builds"
