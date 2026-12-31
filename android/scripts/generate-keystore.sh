#!/usr/bin/env bash
set -euo pipefail

KEYSTORE_PATH="${1:-release.jks}"
KEY_ALIAS="${2:-aviator-lab-release}"

if [[ -f "$KEYSTORE_PATH" ]]; then
  echo "Keystore already exists at $KEYSTORE_PATH"
  exit 1
fi

read -rsp "Enter keystore & key password (min 6 chars): " PASS
echo
read -rsp "Confirm password: " PASS2
echo

if [[ "$PASS" != "$PASS2" || ${#PASS} -lt 6 ]]; then
  echo "Passwords did not match or were shorter than 6 characters."
  exit 1
fi

keytool -genkeypair -v \
  -keystore "$KEYSTORE_PATH" \
  -alias "$KEY_ALIAS" \
  -keyalg RSA \
  -keysize 2048 \
  -validity 10000 \
  -storepass "$PASS" \
  -keypass "$PASS" \
  -dname "CN=YONO PANEL, OU=Education, O=YONO PANEL, L=Local, S=Local, C=US"

cat > keystore.properties <<EOF
storeFile=$KEYSTORE_PATH
storePassword=$PASS
keyAlias=$KEY_ALIAS
keyPassword=$PASS
EOF

echo "Created $KEYSTORE_PATH and keystore.properties"
