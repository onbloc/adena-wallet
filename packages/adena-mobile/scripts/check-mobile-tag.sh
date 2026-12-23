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

# A tag made by _mobile-tag.yml is pushed by RELEASE_BOT, so the person who asked for it is checked instead: whoever
# started the run of this commit titled with the tag's label (run-name in mobile-qa.yml and mobile-rc.yml). A re-run
# does not change .actor. Without RELEASE_BOT the bot is refused like anyone.
if [ -n "${RELEASE_BOT:-}" ] && [ "$ACTOR" = "$RELEASE_BOT" ]; then
  export TITLE="Tag mobile $CHANNEL.${REF#*-"$CHANNEL".}"
  ACTOR=$(gh api "repos/${GITHUB_REPOSITORY:?}/actions/workflows/mobile-$CHANNEL.yml/runs?event=workflow_dispatch&head_sha=${GITHUB_SHA:?}&per_page=100" \
    --jq '[.workflow_runs[] | select(.display_title == env.TITLE)][0].actor.login // ""')
  [ -n "$ACTOR" ] || fail "no run asked for $REF at $GITHUB_SHA"
  echo "$REF was asked for by $ACTOR"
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
