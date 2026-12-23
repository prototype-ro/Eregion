package io.eregion.play;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.security.oauth2.jwt.Jwt;

import io.eregion.common.TooManyRequestsException;
import io.eregion.play.LobbyRepository.CommanderRow;
import io.eregion.play.LobbyRepository.ExportRow;
import io.eregion.play.LobbyRepository.LobbyRow;
import io.eregion.play.LobbyRepository.SeatRow;
import io.eregion.play.LookRepository.Pair;
import io.eregion.play.PlayDtos.DeckExport;
import io.eregion.play.PlayDtos.ExportCard;
import io.eregion.ratelimit.RateLimitProperties;
import io.eregion.ratelimit.RateLimits;

/** Codes that lead nowhere count against the player, so codes cannot be tried until one opens a stranger's lobby. */
class LobbyControllerTest {

	private static Jwt jwtFor(UUID userId) {
		return Jwt.withTokenValue("test-token").header("alg", "none").claim("sub", userId.toString())
				.issuedAt(Instant.now()).expiresAt(Instant.now().plusSeconds(3600)).build();
	}

	@Test
	void codesThatLeadNowhereRunOutAfterTheLimit() {
		// Two misses a minute. A malformed code never reaches the database, so no repository is needed.
		RateLimits limits = new RateLimits(new RateLimitProperties(
				true, false, "", 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 60, 2));
		LobbyController controller = new LobbyController(new LobbyService(new LobbyRepository(null), new LookRepository(null), PlayTickets.off(), new io.eregion.deck.DeckRepository(null, null)), limits,
				new BridgeAddresses(new BridgeAddressRepository(null), "", java.time.Duration.ofMinutes(15), java.time.Clock.systemUTC()));
		Jwt player = jwtFor(UUID.randomUUID());

		assertThatThrownBy(() -> controller.get(player, "nope")).isInstanceOf(LobbyService.UnknownLobby.class).hasMessage("Lobby not found");
		assertThatThrownBy(() -> controller.decks(player, "nope0000")).isInstanceOf(LobbyService.UnknownLobby.class);
		assertThatThrownBy(() -> controller.get(player, "nope")).isInstanceOf(TooManyRequestsException.class);
		assertThatThrownBy(() -> controller.get(jwtFor(UUID.randomUUID()), "nope")).as("another player has their own count")
				.isInstanceOf(LobbyService.UnknownLobby.class);
	}

	/**
	 * A player's cards are theirs alone until they play them: the browser gets the caller's own deck and never a
	 * tablemate's, private decks and custom art included. Held in memory, so it runs without a database.
	 */
	@Test
	void aSeatedPlayerGetsOnlyTheirOwnDeck() {
		UUID lobbyId = UUID.randomUUID();
		UUID host = UUID.randomUUID();
		UUID anna = UUID.randomUUID();
		UUID hostArt = UUID.randomUUID();
		String code = InviteCode.next();
		LobbyRepository lobbies = new LobbyRepository(null) {
			@Override
			public java.util.Optional<LobbyRow> find(String asked) {
				return java.util.Optional.of(new LobbyRow(lobbyId, code, "Friday", "freeform", 4, "started", host, 3, "xmage", "room-1",
						Instant.now(), Instant.now(), null, null, "strict"));
			}

			@Override
			public List<SeatRow> seats(UUID lobby) {
				return List.of(new SeatRow(0, host, "Host", UUID.randomUUID(), "Host's secret brew", true, UUID.randomUUID()),
						new SeatRow(1, anna, "Anna", UUID.randomUUID(), "Anna's", true, UUID.randomUUID()));
			}

			@Override
			public List<ExportRow> export(UUID lobby) {
				return List.of(new ExportRow(0, "Host Only Card", "cmm", "1", 1, "main", "https://cards.scryfall.io/normal/front/h/h/host.jpg", null, false, hostArt),
						new ExportRow(1, "Anna Only Card", "cmm", "2", 1, "main", "https://cards.scryfall.io/normal/front/a/a/anna.jpg", null, false, null));
			}
		};
		LookRepository looks = new LookRepository(null) {
			@Override
			public java.util.Map<Integer, Pair> seatLooks(UUID lobby) {
				return java.util.Map.of(0, new Pair(UUID.randomUUID(), UUID.randomUUID()));
			}
		};
		RateLimits limits = new RateLimits(new RateLimitProperties(
				true, false, "", 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 60, 2));
		LobbyController controller = new LobbyController(new LobbyService(lobbies, looks, PlayTickets.off(), new io.eregion.deck.DeckRepository(null, null)), limits,
				new BridgeAddresses(new BridgeAddressRepository(null), "", java.time.Duration.ofMinutes(15), java.time.Clock.systemUTC()));

		List<DeckExport> annas = controller.decks(jwtFor(anna), code);

		assertThat(annas).extracting(DeckExport::seat).as("only the caller's seat").containsExactly(1);
		assertThat(annas.get(0).cards()).extracting(ExportCard::name).containsExactly("Anna Only Card");
		assertThat(annas.toString()).as("nothing of the other seat: no card, deck name, custom art or look")
				.doesNotContain("Host Only Card").doesNotContain("Host's secret brew").doesNotContain(hostArt.toString());

		List<DeckExport> hosts = controller.decks(jwtFor(host), code);
		assertThat(hosts).extracting(DeckExport::seat).containsExactly(0);
		assertThat(hosts.get(0).cards()).extracting(ExportCard::name).containsExactly("Host Only Card");
		assertThat(hosts.get(0).sleeve()).as("the caller's own look still comes along").isNotNull();

		assertThatThrownBy(() -> controller.decks(jwtFor(UUID.randomUUID()), code)).as("not seated")
				.isInstanceOf(io.eregion.common.ApiException.class).hasMessage("Only players at this table can see its decks");
	}

	/**
	 * The bridge says a game began and reads that back after a restart, so it does not deal the game again. Held in
	 * memory, so it runs without a database.
	 */
	@Test
	void theBridgeReadsBackThatTheGameBegan() {
		UUID lobbyId = UUID.randomUUID();
		String code = InviteCode.next();
		String[] status = { "started" };
		Instant[] begunAt = { null };
		LobbyRepository lobbies = new LobbyRepository(null) {
			private java.util.Optional<LobbyRow> row(String asked) {
				return asked.equals(code) ? java.util.Optional.of(new LobbyRow(lobbyId, code, "Friday", "freeform", 4, status[0],
						UUID.randomUUID(), 3, "xmage", "room-1", Instant.now(), Instant.now(), null, null, "strict")) : java.util.Optional.empty();
			}

			@Override
			public java.util.Optional<LobbyRow> find(String asked) {
				return row(asked);
			}

			@Override
			public java.util.Optional<LobbyRow> lock(String asked) {
				return row(asked);
			}

			@Override
			public void markBegun(UUID lobby) {
				begunAt[0] = Instant.parse("2026-12-23T10:00:00Z");
			}

			@Override
			public Instant gameBegunAt(UUID lobby) {
				return begunAt[0];
			}

			@Override
			public List<SeatRow> seats(UUID lobby) {
				return List.of();
			}

			@Override
			public List<CommanderRow> commanders(UUID lobby) {
				return List.of();
			}

			@Override
			public List<ExportRow> export(UUID lobby) {
				return List.of();
			}
		};
		LookRepository looks = new LookRepository(null) {
			@Override
			public java.util.Map<Integer, Pair> seatLooks(UUID lobby) {
				return java.util.Map.of();
			}
		};
		BridgeController bridge = new BridgeController(new LobbyService(lobbies, looks, PlayTickets.off(), new io.eregion.deck.DeckRepository(null, null)));

		assertThat(bridge.lobby(code).gameBegunAt()).isNull();
		bridge.begun(code);
		assertThat(bridge.lobby(code).gameBegunAt()).isEqualTo(Instant.parse("2026-12-23T10:00:00Z"));
		assertThatThrownBy(() -> bridge.begun(InviteCode.next())).isInstanceOf(LobbyService.UnknownLobby.class);
		status[0] = "open";
		assertThatThrownBy(() -> bridge.begun(code)).isInstanceOf(io.eregion.common.ApiException.class);
	}
}
