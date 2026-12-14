package io.eregion.play.bridge;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import io.eregion.play.bridge.LobbyData.CardEntry;
import io.eregion.play.bridge.LobbyData.DeckExport;
import mage.cards.decks.DeckCardInfo;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

/** Needs XMage's card sets on the class path (the xmage.lib folder). */
class DeckAndLobbyTest {

    private static final String LOBBY = """
            { "lobby": { "code": "ABCD1234", "name": "Friday", "format": "commander", "maxSeats": 4, "status": "started",
                "seats": [ { "seat": 0, "userId": "u-0", "displayName": "Ana", "sleeve": "/api/play/looks/1/image", "playmat": null },
                           { "seat": 2, "userId": "u-2", "displayName": "Bia", "sleeve": null, "playmat": null } ] },
              "decks": [ { "seat": 0, "deckId": "d-0", "deckName": "Elves", "sleeve": "/api/play/looks/1/image", "playmat": "/api/play/looks/2/image",
                "cards": [ { "name": "Marwyn, the Nurturer", "setCode": "dom", "collectorNumber": "172", "quantity": 1, "board": "commander",
                             "image": { "normal": "https://img/marwyn.jpg", "artCrop": "https://img/marwyn-crop.jpg", "back": null, "custom": false } },
                           { "name": "Forest", "setCode": "dom", "collectorNumber": "266", "quantity": 1, "board": "main",
                             "image": { "normal": "/api/art/a", "artCrop": "/api/art/a", "back": null, "custom": true } },
                           { "name": "Forest", "setCode": "dom", "collectorNumber": "266", "quantity": 1, "board": "main",
                             "image": { "normal": "/api/art/b", "artCrop": "/api/art/b", "back": null, "custom": true } },
                           { "name": "Forest", "setCode": "zzz", "collectorNumber": "999", "quantity": 3, "board": "main",
                             "image": { "normal": "https://img/forest.jpg", "artCrop": null, "back": null, "custom": false } },
                           { "name": "Brisela, Voice of Nightmares", "setCode": "emn", "collectorNumber": "15b", "quantity": 1, "board": "main",
                             "image": { "normal": "https://img/brisela.jpg", "artCrop": null, "back": null, "custom": false } },
                           { "name": "Not A Real Card Name", "setCode": "xxx", "collectorNumber": "1", "quantity": 1, "board": "main",
                             "image": { "normal": null, "artCrop": null, "back": null, "custom": false } } ] } ] }
            """;

    @Test
    void theApiAnswerIsRead() {
        LobbyData.Lobby lobby = LobbyData.parseLobby(JsonParser.parseString(LOBBY).getAsJsonObject());
        assertEquals("ABCD1234", lobby.code());
        assertEquals("commander", lobby.format());
        assertEquals(2, lobby.seats().size());
        assertEquals(2, lobby.seats().get(1).seat());
        assertEquals("u-2", lobby.seats().get(1).userId());
        DeckExport deck = lobby.decks().get(0);
        assertEquals("/api/play/looks/1/image", deck.sleeve());
        assertEquals("/api/play/looks/2/image", deck.playmat());
        assertEquals(6, deck.cards().size());
        CardEntry forest = deck.cards().get(1);
        assertTrue(forest.custom());
        assertEquals("/api/art/a", forest.imageNormal());
        assertNull(lobby.decks().get(2));
    }

    @Test
    void aDeckIsResolvedToEnginePrintings() {
        DeckExport deck = LobbyData.parseLobby(JsonParser.parseString(LOBBY).getAsJsonObject()).decks().get(0);
        DeckResolver.Resolved r = DeckResolver.resolve(deck);

        assertEquals(1, r.commanderCount());
        assertEquals(5, r.mainCount());
        assertEquals(1, r.deck().getSideboard().size(), "the commander goes to the engine's sideboard");
        DeckCardInfo commander = r.deck().getSideboard().get(0);
        assertEquals("DOM", commander.getSetCode());
        assertEquals("172", commander.getCardNumber());

        // The exported printing is used when the engine has it; an unknown printing falls back to one it has.
        List<DeckCardInfo> forests = r.deck().getCards();
        assertEquals(5, forests.size());
        assertTrue(forests.stream().filter(c -> c.getSetCode().equals("DOM") && c.getCardNumber().equals("266")).count() >= 2);
        assertTrue(forests.stream().allMatch(c -> c.getCardName().equals("Forest")));

        assertEquals(List.of("Not A Real Card Name"), r.unknown());
        assertEquals(1, r.dropped().size());
        assertTrue(r.dropped().get(0).contains("Brisela"));

        // One image entry per copy, the two custom ones kept apart.
        assertEquals(6, r.entries().size());
        assertEquals(2, r.entries().stream().filter(ImageRegistry.Entry::custom).count());
        assertEquals(2, r.entries().stream().filter(ImageRegistry.Entry::custom).map(ImageRegistry.Entry::normal).distinct().count());
    }
}
