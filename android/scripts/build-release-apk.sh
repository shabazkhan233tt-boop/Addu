#!/usr/bin/env bash
set -euo pipefail

if [[ ! -f keystore.properties && -z "${KEYSTORE_FILE:-}" ]]; then
  echo "Missing keystore.properties. Run ./scripts/generate-keystore.sh first."
  exit 1
fi

if [[ -x ./gradlew ]]; then
  ./gradlew --no-daemon clean assembleRelease
else
  gradle --no-daemon clean assembleRelease
fi

APK_PATH="app/build/outputs/apk/release/app-release.apk"
if [[ -f "$APK_PATH" ]]; then
  echo "Signed release APK built at: $APK_PATH"
  ls -lh "$APK_PATH"
else
  echo "APK not found at expected path: $APK_PATH"
  exit 1
fi
