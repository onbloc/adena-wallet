#!/usr/bin/env bash
# Run first in every mobile-beta upload job, so each attempt (including a
# partial re-run) is checked before the job reads store credentials.
# Passes only when the actor who started or re-ran the attempt is on the
# release allow-list, and the ref is a mobile release tag.
set -euo pipefail

fail() {
  echo "::error::$1"
  exit 1
}

: "${ACTOR:?}" "${REF:?}" "${ORG:?}"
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
