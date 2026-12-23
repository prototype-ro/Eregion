package io.eregion.play.bridge;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import io.eregion.play.bridge.LobbyData.CardEntry;
import io.eregion.play.bridge.LobbyData.DeckExport;
import io.eregion.play.bridge.LobbyData.Lobby;
import io.eregion.play.bridge.LobbyData.SeatInfo;
import mage.cards.decks.DeckCardInfo;
import mage.cards.decks.DeckCardLists;

import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Where a room gets its lobby (seats and decks) and where it reports the result. */
public interface LobbySource {

    /** @param seatsHint dev mode only: how many seats to make up when there is no lobby file */
    Lobby fetch(String code, int seatsHint) throws IOException;

    void finished(String code, List<Integer> winnerSeats) throws IOException;

    /**
     * Social (rematch): asks the site for a new lobby with the same seats and the same decks, already started, and
     * returns its code. A source that cannot make one says so.
     */
    default String rematch(String code) throws IOException {
        throw new IOException("this lobby source cannot make a rematch");
    }

    /**
     * Tells the site that the lobby's game has begun on this bridge, so that a later read of the lobby carries
     * {@code gameBegunAt} and a room lost since is not dealt again (see LostGames). A site that does not know the call
     * answers 404; that and any other failure is the caller's to ignore.
     */
    default void begun(String code) throws IOException {
    }

    /** The API answered and said no (a 4xx): trying again will not help. */
    final class Refused extends IOException {
        public Refused(String message) {
            super(message);
        }
    }

    // ------------------------------------------------------------------ the Eregion API

    final class Http implements LobbySource {
        private final String apiUrl;
        private final String secret;
        private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();

        public Http(String apiUrl, String secret) {
            this.apiUrl = apiUrl;
            this.secret = secret;
        }

        @Override
        public Lobby fetch(String code, int seatsHint) throws IOException {
            HttpRequest req = HttpRequest.newBuilder(URI.create(apiUrl + "/api/play/bridge/lobbies/" + enc(code)))
                    .timeout(Duration.ofSeconds(20))
                    .header("X-Eregion-Bridge-Secret", secret)
                    .header("Accept", "application/json")
                    .GET().build();
            HttpResponse<String> res = send(req);
            if (res.statusCode() == 409) {
                throw new IOException("the lobby has not started or is closed");
            }
            if (res.statusCode() != 200) {
                throw new IOException("The Eregion API answered " + res.statusCode() + " for lobby " + code
                        + (res.statusCode() == 404 ? " (unknown code, or the bridge secret is wrong)" : ""));
            }
            return LobbyData.parseLobby(JsonParser.parseString(res.body()).getAsJsonObject());
        }

        @Override
        public void finished(String code, List<Integer> winnerSeats) throws IOException {
            JsonObject body = new JsonObject();
            JsonArray winners = new JsonArray();
            winnerSeats.forEach(winners::add);
            body.add("winners", winners);
            HttpRequest req = HttpRequest.newBuilder(URI.create(apiUrl + "/api/play/bridge/lobbies/" + enc(code) + "/finished"))
                    .timeout(Duration.ofSeconds(20))
                    .header("X-Eregion-Bridge-Secret", secret)
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(body.toString())).build();
            HttpResponse<String> res = send(req);
            int status = res.statusCode();
            if (status / 100 == 4 && status != 408 && status != 429) {
                throw new Refused("The Eregion API answered " + status + " to the result of lobby " + code);
            }
            if (status / 100 != 2) {
                throw new IOException("The Eregion API answered " + status + " to the result of lobby " + code);
            }
        }

        @Override
        public void begun(String code) throws IOException {
            HttpRequest req = HttpRequest.newBuilder(URI.create(apiUrl + "/api/play/bridge/lobbies/" + enc(code) + "/begun"))
                    .timeout(Duration.ofSeconds(20))
                    .header("X-Eregion-Bridge-Secret", secret)
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString("{}")).build();
            HttpResponse<String> res = send(req);
            int status = res.statusCode();
            if (status / 100 == 4 && status != 408 && status != 429) {
                throw new Refused("The Eregion API answered " + status + " to the start of lobby " + code);
            }
            if (status / 100 != 2) {
                throw new IOException("The Eregion API answered " + status + " to the start of lobby " + code);
            }
        }

        @Override
        public String rematch(String code) throws IOException {
            HttpRequest req = HttpRequest.newBuilder(URI.create(apiUrl + "/api/play/bridge/lobbies/" + enc(code) + "/rematch"))
                    .timeout(Duration.ofSeconds(20))
                    .header("X-Eregion-Bridge-Secret", secret)
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString("{}")).build();
            HttpResponse<String> res = send(req);
            if (res.statusCode() / 100 != 2) {
                throw new IOException("The Eregion API answered " + res.statusCode() + " to the rematch of lobby " + code);
            }
            JsonObject answer = JsonParser.parseString(res.body()).getAsJsonObject();
            return answer.get("code").getAsString();
        }

        private HttpResponse<String> send(HttpRequest req) throws IOException {
            try {
                return http.send(req, HttpResponse.BodyHandlers.ofString());
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new IOException("interrupted", e);
            }
        }

        private static String enc(String s) {
            return URLEncoder.encode(s, StandardCharsets.UTF_8);
        }
    }

    // ------------------------------------------------------------------ development

    /**
     * Development: lobbies and decks from local JSON files.
     * <ul>
     * <li>{@code <dir>/<lobby>.json}: a whole lobby, the shape the API serves (Lobby plus decks);</li>
     * <li>otherwise {@code seatsHint} seats are made up, each with {@code <dir>/deck-<seat>.json},
     *     else {@code <dir>/deck.json} (DeckExport shape), else a built-in mono-green deck.</li>
     * </ul>
     * Results are printed, not posted.
     */
    final class Dev implements LobbySource {
        private final Path dir;

        public Dev(Path dir) {
            this.dir = dir;
        }

        @Override
        public Lobby fetch(String code, int seatsHint) throws IOException {
            String safe = code.replaceAll("[^A-Za-z0-9_-]", "_");
            Path whole = dir.resolve(safe + ".json");
            if (Files.isRegularFile(whole)) {
                return LobbyData.parseLobby(JsonParser.parseString(Files.readString(whole)).getAsJsonObject());
            }
            int n = Math.max(2, seatsHint);
            List<SeatInfo> seats = new ArrayList<>();
            Map<Integer, DeckExport> decks = new LinkedHashMap<>();
            for (int i = 0; i < n; i++) {
                seats.add(new SeatInfo(i, null, "Player " + (i + 1)));
                Path own = dir.resolve("deck-" + i + ".json");
                Path shared = dir.resolve("deck.json");
                DeckExport deck;
                if (Files.isRegularFile(own)) {
                    deck = LobbyData.parseDeck(JsonParser.parseString(Files.readString(own)).getAsJsonObject());
                } else if (Files.isRegularFile(shared)) {
                    deck = LobbyData.parseDeck(JsonParser.parseString(Files.readString(shared)).getAsJsonObject());
                } else {
                    deck = sampleDeck(i);
                }
                decks.put(i, new DeckExport(i, deck.deckId(), deck.deckName(), deck.sleeve(), deck.playmat(), deck.cards()));
            }
            return new Lobby(code, "Dev " + code, "commander", seats, decks);
        }

        @Override
        public void finished(String code, List<Integer> winnerSeats) {
            System.out.println("[dev] lobby " + code + " finished, winners (seat numbers) " + winnerSeats);
        }

        /** Social (rematch): the same lobby under a new code (dev-x becomes dev-x-r1, then dev-x-r2); a lobby file is copied. */
        @Override
        public String rematch(String code) throws IOException {
            java.util.regex.Matcher m = java.util.regex.Pattern.compile("^(.*)-r(\\d+)$").matcher(code);
            String next = m.matches() ? m.group(1) + "-r" + (Integer.parseInt(m.group(2)) + 1) : code + "-r1";
            String safe = code.replaceAll("[^A-Za-z0-9_-]", "_");
            Path whole = dir.resolve(safe + ".json");
            if (Files.isRegularFile(whole)) {
                JsonObject lobby = JsonParser.parseString(Files.readString(whole)).getAsJsonObject();
                lobby.addProperty("code", next);
                Files.writeString(dir.resolve(next.replaceAll("[^A-Za-z0-9_-]", "_") + ".json"), lobby.toString());
            }
            return next;
        }

        /**
         * The built-in mono-green deck as an export. Its Forests are three deck lines with three
         * different images (two of them marked as custom art, one copy each), so per-copy art
         * can be seen without any file.
         */
        public static DeckExport sampleDeck(int seat) {
            DeckCardLists xmage = sample();
            List<CardEntry> cards = new ArrayList<>();
            DeckCardInfo commander = xmage.getSideboard().get(0);
            cards.add(entry(commander, 1, "commander", scryfall(commander), false));
            int forests = 0;
            DeckCardInfo forest = null;
            for (DeckCardInfo c : xmage.getCards()) {
                if (c.getCardName().equals("Forest")) {
                    forests++;
                    forest = c;
                } else {
                    cards.add(entry(c, 1, "main", scryfall(c), false));
                }
            }
            if (forest != null && forests >= 3) {
                cards.add(entry(forest, 1, "main", "/dev-art/seat" + seat + "/forest-a.png", true));
                cards.add(entry(forest, 1, "main", "/dev-art/seat" + seat + "/forest-b.png", true));
                cards.add(entry(forest, forests - 2, "main", scryfall(forest), false));
            }
            return new DeckExport(seat, "dev-deck-" + seat, "Dev mono green",
                    "/dev-art/seat" + seat + "/sleeve.png", "/dev-art/seat" + seat + "/playmat.png", cards);
        }

        private static DeckCardLists cachedSample;

        private static synchronized DeckCardLists sample() {
            if (cachedSample == null) {
                cachedSample = CardCatalog.sampleMonoGreenCommander("Dev mono green");
            }
            return cachedSample;
        }

        private static CardEntry entry(DeckCardInfo c, int quantity, String board, String image, boolean custom) {
            return new CardEntry(c.getCardName(), c.getSetCode().toLowerCase(), c.getCardNumber(), quantity, board,
                    image, custom ? image : null, null, custom);
        }

        private static String scryfall(DeckCardInfo c) {
            return "https://api.scryfall.com/cards/" + c.getSetCode().toLowerCase() + "/" + c.getCardNumber() + "?format=image";
        }
    }
}
