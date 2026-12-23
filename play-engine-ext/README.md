# play-engine-ext: manual actions for XMage 1.4.63

A plugin jar for an unmodified XMage 1.4.63 server that lets Eregion Play carry out "manual" actions (move a card,
tap, counters, life, tokens, set power and toughness, control, face down, transform, draw, mill, scry...) as proper
game actions at the acting player's priority. The play bridge (`play-bridge/`) decides what a player may do and
sends it; this jar does it inside the game. See `docs/play/bridge-as-built-draft.md`, section "Manual mode".

What it is: `io.eregion.xmage.manual.EregionHumanPlayer`, a subclass of XMage's own human player. It behaves exactly
like it, except that a text starting `eregion-manual:1;` sent as the data of a player action (or as a priority
answer) is queued and run at that player's priority. Nothing in the XMage server is changed.

## Build

```sh
./build.sh          # target/eregion-manual-1.4.63.jar (plain javac, no network)
./build.sh test     # also runs the wire-format checks and the face checks (real cards, a game in this JVM, no server)
```

Faces (see `src/test/.../ManualFaceCheck.java` for each case): `transform` turns a transforming card over, and a
modal card with two permanent faces too (XMage 1.4.63 holds both as one permanent with a second side); `flip` flips
a flip card once. Neither works off the battlefield. A move to the battlefield puts a card there as its front; a
modal card whose front is an instant or sorcery enters as its back (Shatterskull Smashing as Shatterskull, the Hammer
Pass), and `back=true` on the move asks for the back of any two-faced card (the table's "Put onto the battlefield as <face>").

`XMAGE_SERVER` (default `~/Developer/xmage-engine/dist/xmage/mage-server`) is read for XMage's jars only.

## Install on an XMage server

1. Copy `target/eregion-manual-1.4.63.jar` into the server's `plugins/` folder, next to
   `mage-player-human-1.4.63.jar` (the jar's manifest names it).
2. In `config/config.xml`, point the Human player type at the new class:

   ```xml
   <playerType name="Human" jar="eregion-manual-1.4.63.jar" className="io.eregion.xmage.manual.EregionHumanPlayer"/>
   ```

3. Restart the server (a new build of the jar is also only read at a restart). A bridge on the same machine sees
   the installed extension by itself; a bridge elsewhere (a container) is started with `BRIDGE_MANUAL_ENGINE=on`.
   Without it the bridge plays every table strict; with it and without the jar the engine ignores manual actions
   (XMage's own human player drops them).

Taking it out again is the reverse: the stock line is
`<playerType name="Human" jar="mage-player-human-1.4.63.jar" className="mage.player.human.HumanPlayer"/>`.

## Licence

XMage is MIT licensed; its notice is in `XMAGE-LICENSE.txt` and is packed into the jar. This module compiles
against XMage's jars and subclasses its human player.
