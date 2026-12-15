#!/bin/sh
# QA only: starts the bridge in REAL mode (tickets from the backend, lobby fetched with the bridge secret).
# Needs: QA_SECRETS (same file as the backend), QA_API_PORT, QA_BRIDGE_PORT, QA_LOG.
set -eu
cd "$(dirname "$0")/.."
XMAGE_LIB="${XMAGE_LIB:-$HOME/Developer/xmage-engine/dist/xmage/mage-server/lib}"
set -a
. "$QA_SECRETS"
set +a
export EREGION_API_URL="http://127.0.0.1:${QA_API_PORT}"
export BRIDGE_PORT="$QA_BRIDGE_PORT"
exec java --add-opens java.base/java.io=ALL-UNNAMED -Djava.awt.headless=true \
  -cp "target/play-bridge.jar:target/lib/*:$XMAGE_LIB/*" io.eregion.play.bridge.Main > "$QA_LOG" 2>&1
