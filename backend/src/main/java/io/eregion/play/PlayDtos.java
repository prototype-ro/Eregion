package io.eregion.play;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

/** The shapes of the play lobby API, as written in docs/play/lobby-api.md. */
public final class PlayDtos {

	private PlayDtos() {
	}

	// ---- requests ----

	/**
	 * A blank name becomes "{host}'s table". format is commander or freeform. ruleLevel is how far players may act by
	 * hand (move cards, counters, life...): strict (rules only), relaxed (the default: allowed, others asked when it
	 * touches their things) or free.
	 */
	public record CreateLobbyRequest(
			@Size(max = LobbyRules.MAX_NAME) String name,
			@NotBlank String format,
			@Min(LobbyRules.MIN_SEATS) @Max(LobbyRules.MAX_SEATS) int maxSeats,
			String ruleLevel) {

		public CreateLobbyRequest(String name, String format, int maxSeats) {
			this(name, format, maxSeats, null);
		}
	}

	/** The host changes the table's rule level while the lobby is open. */
	public record RulesRequest(@NotBlank String ruleLevel) {
	}

	/** Either field may be left out to keep it as it is. Choosing a different deck clears ready unless ready is sent too. */
	public record SeatRequest(UUID deckId, Boolean ready) {
	}

	public record KickRequest(@NotNull UUID userId) {
	}

	/** Where the game was set up. The backend keeps both as given and hands them back on the lobby. */
	public record StartRequest(
			@NotBlank @Size(max = 40) String engine,
			@NotBlank @Size(max = 200) String room) {
	}

	/** From the play bridge when the game is over: the seat numbers that won. Empty is a draw. */
	public record FinishRequest(@NotNull @Size(max = LobbyRules.MAX_SEATS) List<@NotNull Integer> winners) {
	}

	// ---- the lobby ----

	/** ruleLevel: strict, relaxed or free (see CreateLobbyRequest); lobbies made before it existed read strict. */
	public record Lobby(
			String code,
			String name,
			String format,
			int maxSeats,
			String status,
			UUID hostUserId,
			Instant createdAt,
			Instant startedAt,
			int version,
			List<LobbySeat> seats,
			Game game,
			Result result,
			String ruleLevel) {
	}

	/** How the game ended, once the play bridge reported it; null until then and for lobbies closed any other way. */
	public record Result(List<Integer> winners, Instant finishedAt) {
	}

	/**
	 * A short-lived pass to the play bridge for one seated player; the bridge checks it with the shared ticket secret.
	 * bridgeUrl is the bridge's socket address as the bridge last announced it (wss://host), or null; bridgeState is
	 * "online" (bridgeUrl set), "offline" (it announced once but has gone quiet) or "unannounced" (it never did, so the
	 * site uses the address it was built with).
	 */
	public record Ticket(String ticket, Instant expiresAt, String bridgeUrl, String bridgeState) {

		public Ticket(String ticket, Instant expiresAt) {
			this(ticket, expiresAt, null, BridgeAddresses.State.UNANNOUNCED.wire());
		}

		Ticket with(BridgeAddresses.Current bridge) {
			return new Ticket(ticket, expiresAt, bridge.socketUrl(), bridge.state().wire());
		}
	}

	/** The play bridge announces where browsers reach it: https://host, no path. */
	public record AnnounceRequest(@NotBlank String url) {
	}

	/** The address as stored (https), as browsers open it (wss) and when it was announced. */
	public record BridgeAddress(String url, String socketUrl, Instant announcedAt) {
	}

	/**
	 * What the play bridge reads to set a game up: the lobby (you is false everywhere) and every seat's deck.
	 * gameBegunAt is when a bridge said the game had begun, null before.
	 */
	public record BridgeLobby(Lobby lobby, List<DeckExport> decks, Instant gameBegunAt) {
	}

	/**
	 * sleeve and playmat, here and on DeckExport, are image URLs (/api/play/looks/{id}/image): the seated deck's choice,
	 * else the player's default, else null. Only the players at the table (and the owner) can load them.
	 *
	 * deckPlayable is null while the seat has no deck, else whether the deck can be played at this table as it is saved
	 * now; deckProblems says why not (empty when it can). Both are worked out when the lobby is read while it is open, so
	 * a deck fixed in another tab shows without the lobby's version moving. Once started, the decks are the ones the
	 * start checked: true and empty.
	 */
	public record LobbySeat(
			int seat,
			UUID userId,
			String displayName,
			UUID deckId,
			String deckName,
			List<Commander> commanders,
			boolean ready,
			boolean you,
			String sleeve,
			String playmat,
			Boolean deckPlayable,
			List<DeckProblem> deckProblems) {
	}

	/**
	 * One reason a seat's deck cannot be played at this table. code is one of gone, trashed, unsaved, empty (any format)
	 * or, at a Commander table, size (count cards where limit are needed), no_commander, too_many_commanders (count, limit),
	 * commander_pair, not_a_commander, copies, copies_limited, color_identity, banned, not_legal. For the codes about
	 * named cards, count is how many there are and cards names the first few (at most MAX_NAMED). Fields a code does not
	 * use are null or empty. The browser words these from its copy file.
	 */
	public record DeckProblem(String code, Integer count, Integer limit, List<String> cards) {

		public static final int MAX_NAMED = 4;
	}

	/** imageArtCrop is the player's own art when the commander carries custom art. */
	public record Commander(String name, String imageArtCrop) {
	}

	public record Game(String engine, String room) {
	}

	// ---- deck export, for the engine ----

	/** One seat's deck as the engine needs it: commander and main board only. */
	public record DeckExport(int seat, UUID deckId, String deckName, List<ExportCard> cards, String sleeve, String playmat) {
	}

	/**
	 * One entry of a deck. Copies of a card with different art are separate entries. setCode and collectorNumber are a
	 * real printing (Scryfall's lower-case set code) even when the entry shows custom art: the art is only a picture.
	 */
	public record ExportCard(String name, String setCode, String collectorNumber, int quantity, String board, CardImage image) {
	}

	/** custom is true when normal is the player's own art, served by /api/custom-printings/{id}/image. */
	public record CardImage(String normal, String artCrop, String back, boolean custom) {
	}

	// ---- table look: sleeves and playmats ----

	/** One of the player's images. image is its URL, /api/play/looks/{id}/image. */
	public record Look(UUID id, String kind, String label, String image, int width, int height, Instant createdAt) {
	}

	/** The player's images and their defaults (null when none). */
	public record Looks(List<Look> looks, UUID defaultSleeveId, UUID defaultPlaymatId) {
	}

	/** A choice of sleeve and playmat, on a deck or as the player's defaults; null is none. */
	public record LookChoice(UUID sleeveId, UUID playmatId) {
	}
}
