#!/usr/bin/env bash
# Run first in every [Mobile] build, release and publish job, so each attempt (including
# a partial re-run) is checked before the job reads store credentials.
# Passes only when the actor who started or re-ran the attempt (for a tag made by
# _mobile-tag.yml, the one who asked for it) is on the release allow-list, and the ref is a mobile tag of CHANNEL (qa, rc or release).
set -euo pipefail

fail() {
  echo "::error::$1"
  exit 1
}

: "${ACTOR:?}" "${REF:?}" "${ORG:?}" "${CHANNEL:?}"
case "$CHANNEL" in
  qa | rc) suffix="-$CHANNEL\.[0-9A-Za-z]([0-9A-Za-z.-]*[0-9A-Za-z])?" example="-$CHANNEL.<label>" ;;
  release) suffix="" example="" ;;
  *) fail "CHANNEL must be qa, rc or release, not $CHANNEL" ;;
esac
command -v gh > /dev/null || fail "gh is required for the release check"

# Same tag rule as scripts/select-server-env.mjs; the label follows [Extension] QA/RC Build.
if ! [[ "$REF" =~ ^refs/tags/adena-wallet/mobile-v[0-9]+\.[0-9]+\.[0-9]+$suffix$ ]] || [[ "$REF" == *..* ]]; then
  fail "run this from a mobile $CHANNEL tag (adena-wallet/mobile-vX.Y.Z$example), not $REF"
fi

# A tag made by _mobile-tag.yml is pushed by RELEASE_BOT, so the person who asked for it is checked instead. The tag
# records the run and attempt that made it; GitHub says what that attempt was and who started it. Anything missing or
# different is refused, and without RELEASE_BOT the bot is refused like anyone.
if [ -n "${RELEASE_BOT:-}" ] && [ "$ACTOR" = "$RELEASE_BOT" ]; then
  api="repos/${GITHUB_REPOSITORY:?}"
  export TAG="${REF#refs/tags/}" SHA="${GITHUB_SHA:?}" WORKFLOW=".github/workflows/mobile-$CHANNEL.yml"
  export TITLE="Tag mobile $CHANNEL.${TAG#*-"$CHANNEL".}"
  object=$(gh api "$api/git/ref/tags/$TAG" --jq '.object | select(.type == "tag") | .sha')
  [ -n "$object" ] || fail "$TAG does not record the run that made it"
  attempt=$(gh api "$api/git/tags/$object" --jq 'select(.tag == env.TAG and .object.sha == env.SHA) | .message' \
    | sed -nE '1s#^Made by run ([0-9]+) attempt ([0-9]+)$#\1/attempts/\2#p')
  [ -n "$attempt" ] || fail "$TAG does not record the run that made it for $SHA"
  ACTOR=$(gh api "$api/actions/runs/$attempt" --jq 'select((.path | split("@")[0]) == env.WORKFLOW and .event == "workflow_dispatch"
    and .head_sha == env.SHA and .display_title == env.TITLE) | .triggering_actor.login // ""')
  [ -n "$ACTOR" ] || fail "run $attempt did not ask for $TAG at $SHA"
  echo "$TAG was asked for by $ACTOR in run $attempt"
fi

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
[ "$allowed" = true ] || fail "$ACTOR is not allowed to upload or release mobile builds"
