#!/usr/bin/env bash
# Points an npm dist-tag at the newest published build of its channel, and
# never lower than where it already is.
#
#   promote.sh <dist-tag> <version> <package dir>...
#
# Runs hold a lock while they read, compare and write the tag: the tag
# adena-wallet/mcp-promote-lock in origin, created with a fresh annotated tag
# object, which git refuses to push over an existing one. A run that finds the
# lock taken waits for it instead of being dropped. A registry read that fails
# stops the run before anything is written.
#
# Needs push access to origin (the checkout's credentials) and NODE_AUTH_TOKEN.
# PROMOTE_ATTEMPTS and PROMOTE_INTERVAL (seconds) tune the wait; a lock older
# than PROMOTE_STALE seconds is taken as left behind by a run that died.
set -euo pipefail

if [ $# -lt 3 ]; then
  echo "usage: promote.sh <dist-tag> <version> <package dir>..." >&2
  exit 2
fi

channel=$1
version=$2
shift 2

release="$(cd "$(dirname "$0")" && pwd)/release.mjs"
lock=adena-wallet/mcp-promote-lock
attempts=${PROMOTE_ATTEMPTS:-90}
interval=${PROMOTE_INTERVAL:-10}
stale=${PROMOTE_STALE:-900}
held=""

git_bot() {
  git -c user.name="onbloc-release[bot]" \
    -c user.email="341917426+onbloc-release[bot]@users.noreply.github.com" "$@"
}

unlock() {
  [ -n "$held" ] || return 0
  # Only our own lock object is removed.
  if [ "$(git ls-remote origin "refs/tags/$lock" | cut -f1)" = "$held" ]; then
    git push --quiet origin ":refs/tags/$lock" || true
  fi
}
trap unlock EXIT

lock_tag() {
  for _ in $(seq 1 "$attempts"); do
    # Unique per attempt: two identical tag objects would both "succeed".
    owner="run ${GITHUB_RUN_ID:-local}.${GITHUB_RUN_ATTEMPT:-1} pid $$ nonce $RANDOM$RANDOM"
    git_bot tag -f -a "$lock" -m "$owner $(date +%s)" HEAD > /dev/null
    object=$(git rev-parse "refs/tags/$lock")
    if git push --quiet origin "refs/tags/$lock" 2> /dev/null \
      && [ "$(git ls-remote origin "refs/tags/$lock" | cut -f1)" = "$object" ]; then
      held=$object
      return 0
    fi

    if git fetch --quiet --force origin "refs/tags/$lock:refs/tags/$lock" 2> /dev/null; then
      subject=$(git tag -l --format='%(contents:subject)' "$lock")
      since=${subject##* }
      if [[ "$since" =~ ^[0-9]+$ ]] && [ $(($(date +%s) - since)) -gt "$stale" ]; then
        echo "removing a lock left by a run that died: $subject"
        git push --quiet origin ":refs/tags/$lock" || true
        continue
      fi
      echo "waiting for the promotion lock: $subject"
    fi
    sleep "$interval"
  done

  echo "could not take the promotion lock $lock" >&2
  return 1
}

lock_tag

versions=$(npm view @adena-wallet/mcp versions --json --prefer-online)
target=$(node "$release" highest --channel "$channel" --versions "$versions" --include "$version")

for dir in "$@"; do
  name=$(node -p "require(require('path').resolve('$dir', 'package.json')).name")
  current=$(npm view "$name" "dist-tags.$channel" --prefer-online)
  if node "$release" newer --version "$target" --than "$current"; then
    npm dist-tag add "$name@$target" "$channel"
  else
    echo "$name: $channel stays at $current"
  fi
  npm dist-tag rm "$name" ci-pending > /dev/null 2>&1 || true
done
