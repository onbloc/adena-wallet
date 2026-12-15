#!/usr/bin/env bash
# Run first in every mobile-beta upload job, so each attempt (including a
# partial re-run) is checked before the job reads store credentials.
# Passes only when the actor who started or re-ran the attempt is on the
# release allow-list, and the ref is a mobile release tag whose commit is on
# the release branch.
set -euo pipefail

fail() {
  echo "::error::$1"
  exit 1
}

: "${ACTOR:?}" "${REF:?}" "${SHA:?}" "${REPO:?}" "${ORG:?}" "${RELEASE_BRANCH:?}" "${REPO_TOKEN:?}"
command -v gh > /dev/null || fail "gh is required for the release check"

lower() { printf '%s' "$1" | tr '[:upper:]' '[:lower:]'; }
submitters=$(lower ",${SUBMITTERS:-},")
actor=$(lower "$ACTOR")

allowed=false
if [[ "${submitters// /}" == *",$actor,"* ]]; then
  echo "$ACTOR is listed in STORE_SUBMITTERS"
  allowed=true
elif [ -n "${TEAM:-}" ] && [ -n "${TEAM_TOKEN:-}" ]; then
  state=$(GH_TOKEN="$TEAM_TOKEN" gh api "orgs/$ORG/teams/$TEAM/memberships/$ACTOR" --jq .state 2> /dev/null || true)
  if [ "$state" = "active" ]; then
    echo "$ACTOR is a member of $ORG/$TEAM"
    allowed=true
  fi
fi
[ "$allowed" = true ] || fail "$ACTOR is not allowed to upload mobile builds"

if ! [[ "$REF" =~ ^refs/tags/adena-wallet/mobile-v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]; then
  fail "run this from a release tag (adena-wallet/mobile-vX.Y.Z[-label]), not $REF"
fi

# "behind" or "identical": the tagged commit is reachable from the release branch.
status=$(GH_TOKEN="$REPO_TOKEN" gh api "repos/$REPO/compare/$RELEASE_BRANCH...$SHA" --jq .status) ||
  fail "could not compare $SHA with $RELEASE_BRANCH"
case "$status" in
  behind | identical) echo "${REF#refs/tags/} ($SHA) is on $RELEASE_BRANCH" ;;
  *) fail "$SHA is not on $RELEASE_BRANCH ($status)" ;;
esac
