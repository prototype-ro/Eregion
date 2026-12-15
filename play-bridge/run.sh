#!/bin/sh
# Starts the Eregion Play bridge (macOS, Linux). Settings are environment variables, see README.md.
#   ./run.sh          production: needs EREGION_PLAY_TICKET_SECRET and EREGION_PLAY_BRIDGE_SECRET
#   ./run.sh --dev    development: also accepts ws://host:port/ws?dev=<lobby>:<seat>:<name>&seats=N
set -eu
cd "$(dirname "$0")"
XMAGE_LIB="${XMAGE_LIB:-$HOME/Developer/xmage-engine/dist/xmage/mage-server/lib}"
if [ ! -f "$XMAGE_LIB/mage-common-1.4.63.jar" ]; then
  echo "XMAGE_LIB does not point at the XMage server's lib folder: $XMAGE_LIB" >&2
  exit 2
fi
if [ ! -f target/play-bridge.jar ]; then
  ./mvnw -q -DskipTests "-Dxmage.lib=$XMAGE_LIB" package
fi
exec java --add-opens java.base/java.io=ALL-UNNAMED -Djava.awt.headless=true \
  -cp "target/play-bridge.jar:target/lib/*:$XMAGE_LIB/*" io.eregion.play.bridge.Main "$@"
