#!/bin/sh
# Package the Firefox build as an XPI. This is the Firefox counterpart of
# scripts/build-qa.sh (which packages the Chrome build).
#
# Usage: sh scripts/build-firefox-xpi.sh <name> [<channel>]
#   <name> is the tag without adena-wallet/extension-, e.g. v1.24.0-qa.sidepanel
#   <channel> is qa or rc for prerelease builds, empty for a release
#
# Outputs:
#   deploy-firefox/adena-extension-firefox-<tag-name>.xpi
#   deploy-firefox-latest/adena-extension-firefox-v<version>[-<channel>].xpi

tag_name=$1
latest_suffix=${2:+-$2}
if [ -z "$tag_name" ]; then
  echo "usage: sh scripts/build-firefox-xpi.sh <tag-name>" >&2
  exit 1
fi

version=$(awk -F'"' '/"version": ".+"/{ print $4; exit; }' package.json)
file_name=adena-extension-firefox-${tag_name}.xpi
latest_file_name=adena-extension-firefox-v${version}${latest_suffix}.xpi

echo "package version: ${version}"
echo "filename: $file_name"

rm -rf deploy-firefox deploy-firefox-latest

pnpm exec web-ext build \
  --source-dir packages/adena-extension/dist-firefox \
  --artifacts-dir deploy-firefox \
  --filename "$file_name" \
  --overwrite-dest

mkdir -p deploy-firefox-latest
cp "deploy-firefox/${file_name}" "deploy-firefox-latest/${latest_file_name}"

# Same keys build-qa.sh writes, so notification-success.sh reads this build too.
result_info="scripts/result.info"
echo "BUILD_VERSION:$tag_name" > $result_info
echo "PACKAGE_VERSION:$version" >> $result_info
echo "DEPLOY_CURRENT:$file_name" >> $result_info
echo "DEPLOY_LATEST:$latest_file_name" >> $result_info

echo "deploy-firefox/${file_name}"
echo "deploy-firefox-latest/${latest_file_name}"
echo "build success."
