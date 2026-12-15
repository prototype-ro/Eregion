#!/bin/sh
# Compiles the XMage proofs with plain javac against the XMage jars and runs one.
#
#   ./proof.sh humans [count] [game type] [rounds]   N human sessions at one table (default 3, "Commander Free For All", 1)
#   ./proof.sh coverage "<label>" < deck.tsv         share of a deck's cards XMage knows (TSV from eregion_deck.sh)
#
# Extra JVM options go in JAVA_OPTS, for example
#   JAVA_OPTS="-Ddeck=/path/deck.tsv" ./proof.sh humans 3      play a real Eregion deck
#   JAVA_OPTS="-Dreconnect=true" ./proof.sh humans 3 "Commander Free For All" 2
#
# The XMage server must already run on localhost:17171, started on Java 25 with
#   --add-opens java.base/java.io=ALL-UNNAMED
# (without it the server starts but resets every client connection).
set -eu
cd "$(dirname "$0")"
XMAGE_LIB="${XMAGE_LIB:-$HOME/Developer/xmage-engine/dist/xmage/mage-server/lib}"
mkdir -p target/proof-classes
javac -nowarn -d target/proof-classes -cp "$XMAGE_LIB/*" src/main/java/io/eregion/play/bridge/*.java
mode="${1:-humans}"
[ $# -gt 0 ] && shift
case "$mode" in
  humans)   main=io.eregion.play.bridge.MultiHumanProof ;;
  coverage) main=io.eregion.play.bridge.CoverageCheck ;;
  *) echo "unknown mode $mode" >&2; exit 64 ;;
esac
# shellcheck disable=SC2086
exec java ${JAVA_OPTS:-} -Djava.awt.headless=true --add-opens java.base/java.io=ALL-UNNAMED \
  -cp "target/proof-classes:$XMAGE_LIB/*" "$main" "$@"
