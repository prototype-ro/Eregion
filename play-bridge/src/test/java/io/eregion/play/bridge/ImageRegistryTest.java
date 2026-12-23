package io.eregion.play.bridge;

import com.google.gson.JsonObject;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

/** Each card object carries the image of one deck entry, for the whole game. */
class ImageRegistryTest {

    private static ImageRegistry.Entry forest(String normal, boolean custom, int copy) {
        return new ImageRegistry.Entry("Forest", "DOM", "266", "dom", "266", normal, normal + "?crop", null, custom, copy);
    }

    private static List<ImageRegistry.Entry> deck(String seat) {
        List<ImageRegistry.Entry> entries = new ArrayList<>();
        entries.add(forest("/art/" + seat + "/forest-a.png", true, 0));
        entries.add(forest("/art/" + seat + "/forest-b.png", true, 1));
        for (int i = 2; i < 6; i++) {
            entries.add(forest("https://img/forest-dom-266.jpg", false, i));
        }
        return entries;
    }

    @Test
    void twoCopiesOfABasicLandKeepTheirOwnArt() {
        ImageRegistry images = new ImageRegistry();
        images.addDeck("0", deck("0"));

        Map<String, String> first = new HashMap<>();
        for (int i = 0; i < 6; i++) {
            JsonObject image = images.imageFor("0", "card-" + i, "Forest", "DOM", "266");
            first.put("card-" + i, image.get("normal").getAsString());
        }
        // Six objects took six different deck entries: each custom image is on exactly one object.
        assertEquals(1, first.values().stream().filter(u -> u.endsWith("forest-a.png")).count());
        assertEquals(1, first.values().stream().filter(u -> u.endsWith("forest-b.png")).count());
        assertEquals(4, first.values().stream().filter(u -> u.startsWith("https://img/")).count());

        // Asked again, in another order, as from other players' views and after zone changes: unchanged.
        for (int round = 0; round < 3; round++) {
            for (int i = 5; i >= 0; i--) {
                assertEquals(first.get("card-" + i),
                        images.imageFor("0", "card-" + i, "Forest", "DOM", "266").get("normal").getAsString());
            }
        }
    }

    @Test
    void customArtIsMarkedAndSeatsDoNotShare() {
        ImageRegistry images = new ImageRegistry();
        images.addDeck("0", deck("0"));
        images.addDeck("1", deck("1"));
        Set<String> seatOne = new HashSet<>();
        for (int i = 0; i < 6; i++) {
            JsonObject image = images.imageFor("1", "x-" + i, "Forest", "DOM", "266");
            String url = image.get("normal").getAsString();
            seatOne.add(url);
            assertFalse(url.contains("/art/0/"), "seat 1 got seat 0's art");
            assertEquals(url.startsWith("/art/") ? "custom" : "dom", image.get("setCode").getAsString());
        }
        assertTrue(seatOne.contains("/art/1/forest-a.png"));
        assertTrue(seatOne.contains("/art/1/forest-b.png"));
    }

    @Test
    void peekDoesNotTakeACopy() {
        ImageRegistry images = new ImageRegistry();
        images.addDeck("0", List.of(forest("/art/0/forest-a.png", true, 0)));
        assertNotNull(images.peek("0", "Forest", "DOM", "266"));
        assertNotNull(images.peek("0", "Forest", "DOM", "266"));
        assertEquals("/art/0/forest-a.png", images.imageFor("0", "real", "Forest", "DOM", "266").get("normal").getAsString());
        assertTrue(images.seatHasName("0", "Forest"));
        assertFalse(images.seatHasName("0", "Island"));
        assertNull(images.imageFor("0", "other", "Island", "DOM", "1"));
    }

    @Test
    void aDeckLineWithoutAPictureGivesNoImage() {
        ImageRegistry images = new ImageRegistry();
        images.addDeck("0", List.of(new ImageRegistry.Entry("Forest", "DOM", "266", "dom", "266", null, null, null, false, 0)));
        assertNull(images.imageFor("0", "card", "Forest", "DOM", "266"), "image null, never a CardImage with normal null");
        assertNull(images.peek("0", "Forest", "DOM", "266"));
    }
}
