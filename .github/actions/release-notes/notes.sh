#!/usr/bin/env bash
# Release notes limited to the PRs that touched a product's paths.
# Usage: notes.sh <tag> <release-tag regex> <output file> <path>...
# Needs the full history and tags, GH_TOKEN and GH_REPO.
set -euo pipefail

tag=$1
release_tags=$2
out=$3
shift 3

core() {
  [[ $1 =~ v([0-9]+\.[0-9]+\.[0-9]+) ]] && echo "${BASH_REMATCH[1]}"
}

# The previous release is the highest published (not draft, not prerelease)
# release below this tag's version. A bare tag does not count: a failed run can
# leave one without a release, and starting there would hide unshipped PRs.
version=$(core "$tag")
prev=""
prev_version=""
while read -r candidate; do
  v=$(core "$candidate")
  [ "$v" != "$version" ] || continue
  [ "$(printf '%s\n' "$v" "$version" | sort -V | head -1)" = "$v" ] || continue
  if [ -z "$prev_version" ] || [ "$(printf '%s\n' "$v" "$prev_version" | sort -V | tail -1)" = "$v" ]; then
    prev="$candidate"
    prev_version="$v"
  fi
done < <(
  gh api "repos/$GH_REPO/releases" --paginate --jq '.[] | select(.draft == false and .prerelease == false) | .tag_name' \
    | grep -E "$release_tags" \
    | while read -r t; do git rev-parse -q --verify "refs/tags/$t" > /dev/null && echo "$t"; done
)

# main is squash-merged, so each first-parent commit is one PR ending in (#N).
range="$tag"
[ -z "$prev" ] || range="$prev..$tag"
prs=" $(git log --first-parent --format=%s "$range" -- "$@" | sed -nE 's/.*\(#([0-9]+)\)$/\1/p' | tr '\n' ' ') "

args=(-f tag_name="$tag")
[ -z "$prev" ] || args+=(-f previous_tag_name="$prev")
body=$(gh api "repos/$GH_REPO/releases/generate-notes" "${args[@]}" --jq .body)

# Keeps the PR lines (changes and new contributors) of this product; a heading
# is printed only once one of its lines is.
notes=$(printf '%s\n' "$body" | awk -v prs="$prs" '
  /^#+ / { held = held $0 "\n"; next }
  /^\* / {
    if (match($0, /\/pull\/[0-9]+/) && index(prs, " " substr($0, RSTART + 6, RLENGTH - 6) " ")) {
      printf "%s", held; held = ""; print
    }
    next
  }
  /^$/ { if (held == "") print; next }
  { held = ""; print }
')
if ! grep -q '^\* ' <<< "$notes"; then
  notes=$(printf 'No changes in this release.\n\n%s' "$notes")
fi

printf '%s\n' "$notes" > "$out"
echo "previous release: ${prev:-none}"
echo "previous-tag=$prev" >> "${GITHUB_OUTPUT:-/dev/null}"
