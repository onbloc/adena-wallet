#!/usr/bin/env bash
# Checks the AdenaStrictHttp native transport on a real platform: a redirected POST must come back as the
# 3xx, with no request reaching the redirect target.
#   scripts/test-native-strict-http.sh ios [simulator udid]   (default: the first booted simulator)
#   scripts/test-native-strict-http.sh android                 (needs a running emulator or device)
set -euo pipefail

cd "$(dirname "$0")/.."

platform="${1:-}"

case "$platform" in
  android)
    exec ./android/gradlew -p android :app:connectedDebugAndroidTest \
      -Pandroid.testInstrumentationRunnerArguments.class=com.adena.network.StrictHttpClientTest
    ;;
  ios) ;;
  *)
    echo "usage: $0 ios [simulator udid] | android" >&2
    exit 2
    ;;
esac

device="${2:-$(xcrun simctl list devices booted | grep -Eo '[0-9A-F-]{36}' | head -n 1)}"
if [ -z "$device" ]; then
  echo "Boot an iOS simulator first (or pass its udid)." >&2
  exit 2
fi

work="$(mktemp -d)"
trap 'kill "${server:-}" 2>/dev/null || true; rm -rf "$work"' EXIT

xcrun -sdk iphonesimulator clang -fobjc-arc -fmodules \
  -target "$(uname -m)-apple-ios15.5-simulator" \
  -I ios/AdenaMobile \
  ios/AdenaMobile/AdenaStrictHttpRequest.m ios/AdenaMobileNativeTests/strict-http-request-test.m \
  -o "$work/strict-http-request-test"

origin_port=18731
target_port=18732
log="$work/requests.log"
: > "$log"
python3 -I scripts/strict-http-redirect-server.py "$origin_port" "$target_port" "$log" &
server=$!
sleep 1

failed=0
for code in 301 302 303 307 308; do
  : > "$log"
  if ! xcrun simctl spawn "$device" "$work/strict-http-request-test" "http://127.0.0.1:$origin_port/$code" "$code"; then
    echo "FAIL $code: the 3xx did not come back as the response" >&2
    failed=1
  fi
  sleep 0.5
  if grep -q '^target' "$log" || [ "$(grep -c '^origin POST' "$log")" != 1 ]; then
    echo "FAIL $code: expected one origin POST and no target request, got:" >&2
    cat "$log" >&2
    failed=1
  else
    echo "ok $code: $(cat "$log")"
  fi
done

exit "$failed"
