#!/bin/sh
# Builds target/eregion-manual-1.4.63.jar with plain javac (no network, no Maven).
# XMAGE_SERVER: the XMage 1.4.63 server folder (lib/ and plugins/ are read, nothing is written there).
# Tests: ./build.sh test  (runs the wire-format checks in src/test with plain java)
set -eu
cd "$(dirname "$0")"
XMAGE_SERVER="${XMAGE_SERVER:-$HOME/Developer/xmage-engine/dist/xmage/mage-server}"
CP="$XMAGE_SERVER/lib/*:$XMAGE_SERVER/plugins/mage-player-human-1.4.63.jar"
rm -rf target/classes target/test-classes
mkdir -p target/classes
javac --release 25 -encoding UTF-8 -nowarn -cp "$CP" -d target/classes $(find src/main/java -name '*.java')
printf 'Manifest-Version: 1.0\nClass-Path: mage-player-human-1.4.63.jar\nImplementation-Title: Eregion manual actions for XMage 1.4.63\n' > target/MANIFEST.MF
cp XMAGE-LICENSE.txt target/classes/XMAGE-LICENSE.txt
jar --create --file target/eregion-manual-1.4.63.jar --manifest target/MANIFEST.MF -C target/classes .
echo "built target/eregion-manual-1.4.63.jar"
if [ "${1:-}" = "test" ]; then
  mkdir -p target/test-classes
  TEST_CP="$CP:$XMAGE_SERVER/plugins/mage-game-twoplayerduel-1.4.63.jar"
  javac --release 25 -encoding UTF-8 -nowarn -cp "target/classes:$TEST_CP" -d target/test-classes $(find src/test/java -name '*.java')
  java -cp "target/test-classes:target/classes:$CP" io.eregion.xmage.manual.ManualCommandCheck
  # Face changes against the real rules classes and cards, in a game built in this JVM (no server is started or used).
  java -Djava.awt.headless=true -cp "target/test-classes:target/classes:$TEST_CP" io.eregion.xmage.manual.ManualFaceCheck
fi
