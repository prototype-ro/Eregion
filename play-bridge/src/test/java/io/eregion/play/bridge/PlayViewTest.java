package io.eregion.play.bridge;

import mage.players.PlayableObjectsList;
import mage.view.GameView;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Field;

import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;

/**
 * B1.5: a play is checked against the newest view of the seat. After an undo XMage sends only an update (GameImpl.undo:
 * restoreState, fireUpdatePlayersEvent) and asks nothing again, so the open priority prompt still carries the view from
 * before the undo, and what can be played has changed.
 */
class PlayViewTest {

    /** A view with nothing in it but what the test sets (a real one needs a running game). */
    private static GameView view(boolean withPlayable) throws Exception {
        Field f = sun.misc.Unsafe.class.getDeclaredField("theUnsafe");
        f.setAccessible(true);
        GameView gv = (GameView) ((sun.misc.Unsafe) f.get(null)).allocateInstance(GameView.class);
        if (withPlayable) {
            gv.setCanPlayObjects(new PlayableObjectsList());
        }
        return gv;
    }

    @Test
    void theNewerViewDecidesWhatCanBePlayed() throws Exception {
        GameView asked = view(true);
        GameView afterUndo = view(true);
        assertSame(afterUndo, Prompts.playView(asked, afterUndo));
    }

    @Test
    void aNewerViewThatDoesNotSayWhatIsPlayableLeavesThePromptsOwn() throws Exception {
        // The engine lists playable objects only in views made while the seat has priority.
        GameView asked = view(true);
        assertSame(asked, Prompts.playView(asked, view(false)));
        assertSame(asked, Prompts.playView(asked, null));
    }

    @Test
    void aPromptWithoutAViewUsesTheSeats() throws Exception {
        GameView latest = view(true);
        assertSame(latest, Prompts.playView(null, latest));
        GameView bare = view(false);
        assertSame(bare, Prompts.playView(null, bare));
        assertNull(Prompts.playView(null, null));
    }

    @Test
    void theSameViewIsItself() throws Exception {
        GameView one = view(true);
        assertSame(one, Prompts.playView(one, one));
    }
}
