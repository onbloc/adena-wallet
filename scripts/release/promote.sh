#!/usr/bin/env bash
# Points an npm dist-tag at the newest published build of its channel, and
# never lower than where it already is. Shared by adena-mcp and the SDK.
#
#   promote.sh <product> <dist-tag> <version> <package dir>...
#
# <product> is mcp or sdk. The main package goes last: its published versions
# decide the target.
#
# Runs hold a lock while they read, compare and write the tag: the tag
# adena-wallet/<product>-promote-lock in origin, pushed as a fresh annotated tag
# object, which git refuses to push over an existing one. The lock names the
# workflow run and attempt that holds it. A run that finds it taken waits; it
# takes the lock over only once the GitHub API reports that run attempt
# completed, so a writer that is merely slow keeps its lock. Every lock
# deletion is a compare-and-delete on the observed tag object
# (--force-with-lease), so a waiter never deletes a newer lock. A registry read
# that fails stops the run before anything is written.
#
# Needs push access to origin (git credentials), NODE_AUTH_TOKEN,
# and gh with GH_TOKEN and GITHUB_REPOSITORY to look up a holder's run.
# PROMOTE_ATTEMPTS and PROMOTE_INTERVAL (seconds) tune the wait for the lock,
# PROMOTE_PUBLISH_ATTEMPTS the wait for this run's packages: npm holds a new
# version as staged, answering E404, for minutes (reports reach 17).
set -euo pipefail

if [ $# -lt 4 ]; then
  echo "usage: promote.sh <product> <dist-tag> <version> <package dir>..." >&2
  exit 2
fi

product=$1
channel=$2
version=$3
shift 3
case "$product" in
  mcp | sdk) ;;
  *)
    echo "unknown product $product; use mcp or sdk" >&2
    exit 2
    ;;
esac

release="$(cd "$(dirname "$0")" && pwd)/versions.mjs"
lock=adena-wallet/$product-promote-lock
attempts=${PROMOTE_ATTEMPTS:-90}
publish_attempts=${PROMOTE_PUBLISH_ATTEMPTS:-180}
interval=${PROMOTE_INTERVAL:-10}
held=""

git_bot() {
  git -c user.name="onbloc-release[bot]" \
    -c user.email="341917426+onbloc-release[bot]@users.noreply.github.com" "$@"
}

remote_lock() {
  git ls-remote origin "refs/tags/$lock" | cut -f1
}

# Deletes the lock only if origin still has exactly the given tag object.
delete_lock() {
  git push --quiet --force-with-lease="refs/tags/$lock:$1" origin ":refs/tags/$lock" 2> /dev/null
}

unlock() {
  [ -n "$held" ] || return 0
  delete_lock "$held" || true
}
trap unlock EXIT

# True only if the run attempt that wrote the lock subject has completed.
holder_stopped() {
  local subject=$1 run attempt status
  if [[ ! "$subject" =~ ^run\ ([0-9]+)\.([0-9]+)\  ]]; then
    return 1
  fi
  run=${BASH_REMATCH[1]}
  attempt=${BASH_REMATCH[2]}
  [ -n "${GITHUB_REPOSITORY:-}" ] || return 1
  status=$(gh api "repos/$GITHUB_REPOSITORY/actions/runs/$run/attempts/$attempt" --jq .status 2> /dev/null) || return 1
  [ "$status" = "completed" ]
}

lock_tag() {
  for _ in $(seq 1 "$attempts"); do
    # Unique per attempt: two identical tag objects would both "succeed".
    owner="run ${GITHUB_RUN_ID:-local}.${GITHUB_RUN_ATTEMPT:-1} pid $$ nonce $RANDOM$RANDOM"
    git_bot tag -f -a "$lock" -m "$owner $(date +%s)" HEAD > /dev/null
    object=$(git rev-parse "refs/tags/$lock")
    if git push --quiet origin "refs/tags/$lock" 2> /dev/null && [ "$(remote_lock)" = "$object" ]; then
      held=$object
      return 0
    fi

    observed=$(remote_lock)
    if [ -n "$observed" ] && git fetch --quiet --force origin "refs/tags/$lock:refs/tags/$lock" 2> /dev/null \
      && [ "$(git rev-parse "refs/tags/$lock")" = "$observed" ]; then
      subject=$(git tag -l --format='%(contents:subject)' "$lock")
      if holder_stopped "$subject"; then
        echo "taking over a lock its run no longer holds: $subject"
        delete_lock "$observed" || true
        continue
      fi
      echo "waiting for the promotion lock: $subject"
    fi
    sleep "$interval"
  done

  echo "could not take the promotion lock $lock; if its run has stopped, delete the tag" >&2
  return 1
}

# A just-published version answers E404 while npm holds it as staged; any
# other read failure stops the run.
wait_published() {
  local name=$1 out
  for ((i = 0; i < publish_attempts; i++)); do
    if out=$(npm view "$name@$version" version --prefer-online 2>&1) && [ -n "$out" ]; then
      return 0
    fi
    if ! grep -q E404 <<< "$out"; then
      echo "$out" >&2
      return 1
    fi
    echo "waiting for npm to show $name@$version"
    sleep "$interval"
  done
  echo "$name@$version is still not on npm" >&2
  return 1
}

for dir in "$@"; do
  wait_published "$(node -p "require(require('path').resolve(process.argv[1], 'package.json')).name" "$dir")"
done

lock_tag

# Reads name it at $version: without a version, npm view answers for `latest`
# and prints nothing before the first release, which would read as an unset tag.
main="$(node -p "require(require('path').resolve(process.argv[1], 'package.json')).name" "${!#}")"
versions=$(npm view "$main@$version" versions --json --prefer-online)
target=$(node "$release" highest --channel "$channel" --versions "$versions" --include "$version")

for dir in "$@"; do
  name=$(node -p "require(require('path').resolve(process.argv[1], 'package.json')).name" "$dir")
  current=$(npm view "$name@$version" "dist-tags.$channel" --prefer-online)
  if node "$release" newer --version "$target" --than "$current"; then
    npm dist-tag add "$name@$target" "$channel"
  else
    echo "$name: $channel stays at $current"
  fi
  npm dist-tag rm "$name" ci-pending > /dev/null 2>&1 || true
done
