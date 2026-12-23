package io.eregion.play.bridge;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;

import java.util.ArrayDeque;
import java.util.Deque;
import java.util.List;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** A face-down card says nothing about what it is: not by a picture, and not by an id seen before. */
class FaceDownSecrecyTest {

    private static final String CARD = "11111111-1111-1111-1111-111111111111";
    private static final String OTHER = "22222222-2222-2222-2222-222222222222";
    private static final String ALIAS_1 = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1";
    private static final String ALIAS_2 = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2";

    private static FaceAlias alias() {
        Deque<String> ids = new ArrayDeque<>(List.of(ALIAS_1, ALIAS_2));
        return new FaceAlias(ids::poll);
    }

    @Test
    void anAbilityOfAFaceDownSourceShowsItsPictureToItsControllerOnly() {
        assertTrue(StateMapper.abilityImageShown(false, "1", "0"), "a face-up source is public");
        assertTrue(StateMapper.abilityImageShown(true, "0", "0"), "the controller knows its own card");
        assertFalse(StateMapper.abilityImageShown(true, "1", "0"), "another player must not see what the morph is");
        assertFalse(StateMapper.abilityImageShown(true, "1", null), "nor when the controller is not known");
    }

    @Test
    void aHiddenFaceDownCardGoesOutUnderAnAlias() {
        FaceAlias a = alias();
        a.update(Set.of(CARD));
        String out = a.out("{\"id\":\"" + CARD + "\",\"targets\":[\"" + CARD + "\",\"" + OTHER + "\"]}");
        assertFalse(out.contains(CARD), "the id the viewer knew the card by is gone from the message");
        assertEquals("{\"id\":\"" + ALIAS_1 + "\",\"targets\":[\"" + ALIAS_1 + "\",\"" + OTHER + "\"]}", out);
    }

    @Test
    void theAliasIsStableWhileHiddenAndFreshTheNextTime() {
        FaceAlias a = alias();
        a.update(Set.of(CARD));
        a.update(Set.of(CARD, OTHER));
        assertTrue(a.out(CARD).equals(ALIAS_1), "the same alias in every state while it stays face down");
        a.update(Set.of());             // turned face up: its real id shows again
        assertEquals(CARD, a.out(CARD));
        assertTrue(a.isEmpty());
        FaceAlias b = alias();
        b.update(Set.of(CARD));
        b.update(Set.of());
        b.update(Set.of(CARD));         // face down again later
        assertEquals(ALIAS_2, b.out(CARD), "a new alias: the two times face down cannot be told to be one card");
    }

    @Test
    void whatTheViewerSendsIsReadBack() {
        FaceAlias a = alias();
        a.update(Set.of(CARD));
        String in = a.in("{\"t\":\"answer\",\"id\":\"0-4\",\"answer\":{\"kind\":\"pick\",\"ids\":[\"" + ALIAS_1.toUpperCase() + "\",\"" + OTHER + "\"]}}");
        assertEquals("{\"t\":\"answer\",\"id\":\"0-4\",\"answer\":{\"kind\":\"pick\",\"ids\":[\"" + CARD + "\",\"" + OTHER + "\"]}}", in);
    }

    @Test
    void theRealIdOfAHiddenCardIsNotTakenFromTheViewer() {
        FaceAlias a = alias();
        a.update(Set.of(CARD));
        String in = a.in("{\"ids\":[\"" + CARD + "\"]}");
        assertEquals("{\"ids\":[\"" + FaceAlias.NOTHING + "\"]}", in,
                "answered with the old id, the bridge would tell the table whether its guess was right");
    }

    @Test
    void withNothingHiddenMessagesAreUntouched() {
        FaceAlias a = alias();
        String json = "{\"id\":\"" + CARD + "\"}";
        assertTrue(json == a.out(json));
        assertTrue(json == a.in(json));
    }

    @Test
    void hiddenObjectsAreReadFromTheStateMadeForTheViewer() {
        JsonObject state = JsonParser.parseString("{\"seats\":[{\"id\":\"0\",\"hand\":null,"
                + "\"battlefield\":[{\"id\":\"" + CARD + "\",\"name\":\"\",\"faceDown\":true},"
                + "{\"id\":\"" + OTHER + "\",\"name\":\"Morph: Gathan Raiders\",\"faceDown\":true},"
                + "{\"id\":\"33333333-3333-3333-3333-333333333333\",\"name\":\"Forest\",\"faceDown\":false}],"
                + "\"graveyard\":[],\"exile\":[{\"id\":\"44444444-4444-4444-4444-444444444444\",\"name\":\"\",\"faceDown\":true}],\"command\":[]}],"
                + "\"stack\":[{\"id\":\"55555555-5555-5555-5555-555555555555\",\"name\":\"\",\"faceDown\":true}]}").getAsJsonObject();
        assertEquals(Set.of(CARD, "44444444-4444-4444-4444-444444444444", "55555555-5555-5555-5555-555555555555"),
                FaceAlias.hiddenIds(state), "face down with no name: hidden; a face-down card the viewer may look at keeps its id");
    }

    @Test
    void spectatorsSeeNothingOfAFaceDownSourceOnTheStack() {
        // The state made for the controller: the ability carries the face-down card's picture and name.
        JsonObject state = JsonParser.parseString("{\"seats\":[{\"id\":\"0\",\"hand\":[],"
                + "\"battlefield\":[{\"id\":\"" + CARD + "\",\"name\":\"Morph: Gathan Raiders\",\"faceDown\":true,\"image\":{\"normal\":\"raiders.jpg\"}}],"
                + "\"graveyard\":[],\"exile\":[],\"command\":[]}],"
                + "\"stack\":[{\"id\":\"" + OTHER + "\",\"kind\":\"ability\",\"name\":\"Gathan Raiders ability\",\"faceDown\":false,"
                + "\"source\":\"" + CARD + "\",\"image\":{\"normal\":\"raiders.jpg\"}}]}").getAsJsonObject();
        JsonObject shown = Social.publicState(state);
        String text = shown.toString();
        assertFalse(text.contains("raiders.jpg"), text);
        assertFalse(text.contains("Gathan"), text);
        assertEquals("Ability", shown.getAsJsonArray("stack").get(0).getAsJsonObject().get("name").getAsString());
        assertNotEquals(state.toString(), text);
    }
}
