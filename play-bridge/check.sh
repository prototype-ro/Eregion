#!/bin/sh
# End-to-end check: starts the bridge in dev mode on a spare port, then runs scripted browsers
# over WebSocket: a 3-seat game, a 2-seat game and a 6-seat game. Needs the XMage server running
# on XMAGE_HOST:XMAGE_PORT (default localhost:17171). Output of the bridge: target/check-bridge.log
set -eu
cd "$(dirname "$0")"
XMAGE_LIB="${XMAGE_LIB:-$HOME/Developer/xmage-engine/dist/xmage/mage-server/lib}"
PORT="${CHECK_PORT:-8799}"
SECRET="check-secret-not-for-production"
./mvnw -q -DskipTests "-Dxmage.lib=$XMAGE_LIB" package
CP="target/play-bridge.jar:target/lib/*:$XMAGE_LIB/*"
JAVA="java --add-opens java.base/java.io=ALL-UNNAMED -Djava.awt.headless=true"
BRIDGE_PORT="$PORT" EREGION_PLAY_TICKET_SECRET="$SECRET" EREGION_API_URL="http://localhost:9" \
  BRIDGE_DEV_DECKS="${BRIDGE_DEV_DECKS:-dev-decks}" \
  $JAVA -cp "$CP" io.eregion.play.bridge.Main --dev > target/check-bridge.log 2>&1 &
BRIDGE_PID=$!
trap 'kill $BRIDGE_PID 2>/dev/null || true' EXIT
i=0
until curl -sf "http://localhost:$PORT/health" >/dev/null 2>&1; do
  i=$((i + 1))
  if [ $i -gt 60 ]; then echo "the bridge did not come up, see target/check-bridge.log" >&2; exit 1; fi
  /bin/sleep 1
done
status=0
for run in "3 4" "2 4" "6 2"; do
  set -- $run
  echo "================ $1 seats, $2 rounds ================"
  $JAVA -cp "$CP" io.eregion.play.bridge.check.IntegrationCheck "ws://localhost:$PORT" "$1" "$2" "$SECRET" || status=1
done
echo "================ bridge log (rooms) ================"
grep "^\[room\|^\[dev\]\|^\[bridge\]" target/check-bridge.log || true
exit $status
