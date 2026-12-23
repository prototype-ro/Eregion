package io.eregion.deck;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import java.util.UUID;
import java.util.function.Supplier;

import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import io.eregion.auth.UserRepository;
import io.eregion.common.ApiException;
import io.eregion.deck.DeckDtos.CreateDeckRequest;
import io.eregion.deck.DeckDtos.DeckCardInput;
import io.eregion.deck.DeckDtos.DeckCardLine;
import io.eregion.deck.DeckDtos.DeckDraft;
import io.eregion.deck.DeckDtos.DraftRequest;
import io.eregion.support.PostgresTest;

/** Autosave's draft against a real database: one per deck, owner only, and the version history never moves. */
class DeckDraftTest extends PostgresTest {

	private static DeckService service;
	private static DeckRepository decks;
	private static DeckDraftService drafts;
	private static TransactionTemplate tx;
	private static UUID sol;
	private static UUID ponder;

	private UUID user;

	@BeforeAll
	static void wire() {
		decks = new DeckRepository(jdbc, new JdbcTemplate(dataSource));
		service = new DeckService(decks, new UserRepository(jdbc));
		drafts = new DeckDraftService(service, decks, new DeckDraftRepository(jdbc));
		tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
		sol = card("Sol Ring", "Artifact");
		ponder = card("Ponder", "Sorcery");
	}

	@BeforeEach
	void newPlayer() {
		user = player();
	}

	private static UUID player() {
		return jdbc.sql("INSERT INTO users (email, password_hash, display_name, email_verified) VALUES (:email, 'x', 'Player', true) RETURNING id")
				.param("email", "draft-" + UUID.randomUUID() + "@example.com").query(UUID.class).single();
	}

	private static UUID card(String name, String type) {
		return jdbc.sql("""
				INSERT INTO cards (scryfall_id, name, type_line, primary_type, commander_legality)
				VALUES (gen_random_uuid(), :name, :type, :type, 'legal')
				ON CONFLICT (lower(name)) DO UPDATE SET name = EXCLUDED.name RETURNING id
				""").param("name", name).param("type", type).query(UUID.class).single();
	}

	private static DeckCardInput line(UUID card, int quantity) {
		return new DeckCardInput(card, quantity, "main", null, List.of(), null);
	}

	private <T> T inTx(Supplier<T> work) {
		return tx.execute(status -> work.get());
	}

	private UUID newDeck(DeckCardInput... cards) {
		return inTx(() -> service.create(user, new CreateDeckRequest("Drafts", "commander", "start", List.of(cards)))).id();
	}

	private void keep(UUID deck, Integer base, DeckCardInput... lines) {
		tx.executeWithoutResult(status -> drafts.save(deck, user, new DraftRequest(base, List.of(lines))));
	}

	private DeckDraft draft(UUID deck) {
		return inTx(() -> drafts.find(deck, user)).orElseThrow();
	}

	private int rows(UUID deck) {
		return jdbc.sql("SELECT count(*) FROM deck_drafts WHERE deck_id = :d").param("d", deck).query(Integer.class).single();
	}

	@Test
	void theNewestDraftReplacesTheOneBeforeAndLeavesTheVersionAlone() {
		UUID deck = newDeck(line(sol, 1));
		var before = inTx(() -> service.version(deck, user, 1));
		assertThat(inTx(() -> drafts.find(deck, user))).isEmpty();

		keep(deck, 1, line(sol, 2));
		keep(deck, 1, new DeckCardInput(ponder, 3, "maybe", null, List.of("Draw", "Cheap"), null, 2), line(sol, 4));

		DeckDraft kept = draft(deck);
		assertThat(kept.baseVersion()).isEqualTo(1);
		assertThat(kept.updatedAt()).isNotNull();
		assertThat(kept.lines()).extracting(l -> l.name() + " x" + l.quantity() + " " + l.board() + " #" + l.copy() + " " + l.tags())
				.containsExactly("Sol Ring x4 main #1 []", "Ponder x3 maybe #2 [Draw, Cheap]");
		assertThat(rows(deck)).isEqualTo(1);
		assertThat(inTx(() -> service.version(deck, user, 1))).isEqualTo(before);
		assertThat(inTx(() -> service.versions(deck, user))).hasSize(1);
	}

	@Test
	void aDraftOfAnUnchangedVersionReadsBackLikeTheVersion() {
		UUID deck = newDeck(line(sol, 1), line(ponder, 2));
		List<DeckCardLine> version = inTx(() -> service.version(deck, user, 1)).cards();

		keep(deck, 1, version.stream().map(DeckCardLine::toInput).toArray(DeckCardInput[]::new));

		assertThat(draft(deck).lines()).isEqualTo(version);
	}

	@Test
	void customArtRemovedSinceFallsBackToTheCardsOwn() {
		UUID art = jdbc.sql("""
				INSERT INTO custom_printings (user_id, card_id, label, content_type, data, size_bytes)
				VALUES (:user, :card, 'Mine', 'image/png', '\\x00'::bytea, 1) RETURNING id
				""").param("user", user).param("card", sol).query(UUID.class).single();
		UUID deck = newDeck();
		keep(deck, null, new DeckCardInput(sol, 1, "main", null, List.of(), art));
		assertThat(draft(deck).lines()).singleElement().extracting(DeckCardLine::customPrintingId).isEqualTo(art);

		jdbc.sql("DELETE FROM custom_printings WHERE id = :id").param("id", art).update();
		assertThat(draft(deck).lines()).singleElement().extracting(DeckCardLine::customPrintingId).isNull();
	}

	@Test
	void aDeckWithNoVersionAndAnEmptyListCanBothBeKept() {
		UUID deck = newDeck();
		keep(deck, null, line(sol, 1));
		assertThat(draft(deck).baseVersion()).isNull();

		keep(deck, null);
		assertThat(draft(deck).lines()).isEmpty();
	}

	@Test
	void clearingRemovesItAndMayBeRepeated() {
		UUID deck = newDeck(line(sol, 1));
		keep(deck, 1, line(sol, 2));

		tx.executeWithoutResult(status -> drafts.clear(deck, user));
		tx.executeWithoutResult(status -> drafts.clear(deck, user));

		assertThat(inTx(() -> drafts.find(deck, user))).isEmpty();
	}

	@Test
	void anotherPlayerSeesNoDeckAtAll() {
		UUID deck = newDeck(line(sol, 1));
		keep(deck, 1, line(sol, 2));
		UUID stranger = player();
		List<Runnable> calls = List.of(
				() -> drafts.find(deck, stranger),
				() -> drafts.save(deck, stranger, new DraftRequest(1, List.of(line(sol, 9)))),
				() -> drafts.clear(deck, stranger));

		for (Runnable call : calls) {
			assertThatThrownBy(call::run).isInstanceOfSatisfying(ApiException.class, ex -> assertThat(ex.status()).isEqualTo(HttpStatus.NOT_FOUND));
		}
		assertThat(draft(deck).lines()).singleElement().extracting(DeckCardLine::quantity).isEqualTo(2);
	}

	@Test
	void aMissingBaseVersionAndAnUnknownCardAreRefused() {
		UUID deck = newDeck(line(sol, 1));

		assertThatThrownBy(() -> keep(deck, 7, line(sol, 2))).isInstanceOf(ApiException.class).hasMessageContaining("Version 7");
		assertThatThrownBy(() -> keep(deck, 1, line(UUID.randomUUID(), 1))).isInstanceOf(ApiException.class).hasMessageContaining("catalog");
		assertThat(rows(deck)).isZero();
	}

	@Test
	void itGoesWithTheDeckAndWithTheAccount() {
		UUID deleted = newDeck(line(sol, 1));
		keep(deleted, 1, line(sol, 2));
		tx.executeWithoutResult(status -> decks.delete(deleted));
		assertThat(rows(deleted)).isZero();

		UUID deck = newDeck(line(sol, 1));
		keep(deck, 1, line(sol, 2));
		// The same steps as AccountService.deleteAccount.
		tx.executeWithoutResult(status -> {
			decks.deckIds(user).forEach(decks::delete);
			new UserRepository(jdbc).delete(user);
		});
		assertThat(rows(deck)).isZero();
	}
}
