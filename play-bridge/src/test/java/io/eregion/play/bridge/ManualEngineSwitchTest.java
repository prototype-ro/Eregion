package io.eregion.play.bridge;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * The manual-engine switch: said outright it is obeyed; left out, manual actions are on only when the XMage server
 * this bridge talks to is the one on this machine and its folder has the extension installed. A server without the
 * extension drops manual actions without a word, so "on" is never guessed.
 */
class ManualEngineSwitchTest {

    static final String STOCK = "<playerType name=\"Human\" jar=\"mage-player-human-1.4.63.jar\" className=\"mage.player.human.HumanPlayer\"/>";
    static final String EXTENDED = "<playerType name=\"Human\" jar=\"eregion-manual-1.4.63.jar\" className=\"io.eregion.xmage.manual.EregionHumanPlayer\"/>";

    /** An XMage server folder: lib/, plugins/ (with the extension's jar or not) and config/config.xml. */
    static Path server(Path root, boolean jar, String humanLine) throws IOException {
        Files.createDirectories(root.resolve("lib"));
        Files.createDirectories(root.resolve("plugins"));
        Files.createDirectories(root.resolve("config"));
        if (jar) {
            Files.writeString(root.resolve("plugins").resolve("eregion-manual-1.4.63.jar"), "jar");
        }
        Files.writeString(root.resolve("config").resolve("config.xml"), "<config><playerTypes>\n" + humanLine + "\n</playerTypes></config>");
        return root;
    }

    @Test
    void saidOutrightItIsObeyed(@TempDir Path tmp) throws IOException {
        Path with = server(tmp.resolve("with"), true, EXTENDED);
        Path without = server(tmp.resolve("without"), false, STOCK);
        assertTrue(Config.manualEngine("on", "localhost", without));
        assertTrue(Config.manualEngine(" TRUE ", "engine", null));
        assertFalse(Config.manualEngine("off", "localhost", with));
        assertFalse(Config.manualEngine("false", "localhost", with));
    }

    @Test
    void leftOutItFollowsTheServerOnThisMachine(@TempDir Path tmp) throws IOException {
        Path with = server(tmp.resolve("with"), true, EXTENDED);
        for (String unset : new String[]{null, "", "  ", "auto"}) {
            assertTrue(Config.manualEngine(unset, "localhost", with), "installed and local: on (" + unset + ")");
            assertTrue(Config.manualEngine(unset, "127.0.0.1", with));
        }
        assertFalse(Config.manualEngine(null, "localhost", server(tmp.resolve("stock"), false, STOCK)), "a stock server: off");
        assertFalse(Config.manualEngine(null, "localhost", server(tmp.resolve("jarOnly"), true, STOCK)), "the jar alone is not loaded");
        assertFalse(Config.manualEngine(null, "localhost", server(tmp.resolve("lineOnly"), false, EXTENDED)), "the line alone has no jar");
        assertFalse(Config.manualEngine(null, "localhost", tmp.resolve("nothing")), "no server folder: off");
        assertFalse(Config.manualEngine(null, "localhost", null), "jars from somewhere else: off");
    }

    @Test
    void aServerElsewhereIsNeverGuessed(@TempDir Path tmp) throws IOException {
        Path with = server(tmp.resolve("with"), true, EXTENDED);
        assertFalse(Config.manualEngine(null, "engine", with), "the folder here says nothing about a server elsewhere");
        assertFalse(Config.manualEngine("auto", "192.168.0.20", with));
        assertFalse(Config.manualEngine("nonsense", "localhost", with), "an unknown word is off, as before");
    }

    @Test
    void theServerFolderIsTheOneHoldingTheJarsInUse() {
        // The tests run on the XMage jars of -Dxmage.lib, a server's lib folder.
        Path jar = Config.jarOf(mage.remote.SessionImpl.class);
        assertTrue(jar != null && jar.getFileName().toString().startsWith("mage-common-"), String.valueOf(jar));
        assertEquals(jar.getParent().getParent(), Config.xmageServerDir());
    }
}
