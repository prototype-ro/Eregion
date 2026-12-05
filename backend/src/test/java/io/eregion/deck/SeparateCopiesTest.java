package io.eregion.deck;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import java.util.UUID;
import java.util.function.Supplier;

import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import io.eregion.auth.UserRepository;
import io.eregion.common.ApiException;
import io.eregion.deck.DeckDtos.CreateDeckRequest;
import io.eregion.deck.DeckDtos.DeckCardInput;
import io.eregion.deck.DeckDtos.DeckCardLine;
import io.eregion.deck.DeckDtos.SaveVersionRequest;
import io.eregion.support.PostgresTest;

/**
 * A deck can hold the same card as separate entries, each with art of its own (Nazgul #1 and Nazgul #2), against a
 * real database: saved, read back, compared, counted and restored from the trash as separate entries.
 */
class SeparateCopiesTest extends PostgresTest {

	private static DeckService service;
	private static TransactionTemplate tx;
	private static UUID nazgul;
	private static UUID sol;

	private UUID user;

	@BeforeAll
	static void wire() {
		service = new DeckService(new DeckRepository(jdbc, new JdbcTemplate(dataSource)), new UserRepository(jdbc));
		tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
		nazgul = card("Nazgûl", "Creature");
		sol = card("Sol Ring", "Artifact");
	}

	@BeforeEach
	void newPlayer() {
		user = jdbc.sql("INSERT INTO users (email, password_hash, display_name, email_verified) VALUES (:email, 'x', 'Player', true) RETURNING id")
				.param("email", "copies-" + UUID.randomUUID() + "@example.com").query(UUID.class).single();
	}

	private static UUID card(String name, String type) {
		return jdbc.sql("""
				INSERT INTO cards (scryfall_id, name, type_line, primary_type, commander_legality)
				VALUES (gen_random_uuid(), :name, :type, :type, 'legal')
				ON CONFLICT (lower(name)) DO UPDATE SET name = EXCLUDED.name RETURNING id
				""").param("name", name).param("type", type).query(UUID.class).single();
	}

	private UUID art(UUID card, String label) {
		return jdbc.sql("""
				INSERT INTO custom_printings (user_id, card_id, label, content_type, data, size_bytes)
				VALUES (:user, :card, :label, 'image/png', '\\x00'::bytea, 1) RETURNING id
				""").param("user", user).param("card", card).param("label", label).query(UUID.class).single();
	}

	private static DeckCardInput entry(UUID card, int quantity, UUID customArt, int copy) {
		return new DeckCardInput(card, quantity, "main", null, List.of(), customArt, copy);
	}

	private <T> T inTx(Supplier<T> work) {
		return tx.execute(status -> work.get());
	}

	private UUID newDeck(DeckCardInput... cards) {
		return inTx(() -> service.create(user, new CreateDeckRequest("Copies", "commander", "start", List.of(cards)))).id();
	}

	private List<DeckCardLine> cards(UUID deck, int version) {
		return inTx(() -> service.version(deck, user, version)).cards();
	}

	private static String described(DeckCardLine line) {
		return line.name() + " #" + line.copy() + " x" + line.quantity() + " " + line.setName();
	}

	@Test
	void entriesOfTheSameCardKeepTheirOwnArtAndQuantity() {
		UUID witchKing = art(nazgul, "Witch-king");
		UUID khamul = art(nazgul, "Khamul");
		UUID deck = newDeck(entry(nazgul, 2, witchKing, 1), entry(nazgul, 1, khamul, 2), entry(sol, 1, null, 1));

		assertThat(cards(deck, 1)).filteredOn(line -> line.cardId().equals(nazgul)).extracting(SeparateCopiesTest::described)
				.containsExactly("Nazgûl #1 x2 Witch-king", "Nazgûl #2 x1 Khamul");
	}

	@Test
	void theSameEntryTwiceIsRefused() {
		assertThatThrownBy(() -> newDeck(entry(nazgul, 1, null, 2), entry(nazgul, 1, null, 2)))
				.isInstanceOf(ApiException.class).hasMessageContaining("twice");
	}

	@Test
	void aDraftWithoutCopyNumbersIsTheFirstEntry() {
		UUID deck = newDeck(new DeckCardInput(nazgul, 3, "main", null, List.of(), null));

		assertThat(cards(deck, 1)).singleElement().extracting(DeckCardLine::copy).isEqualTo(1);
	}

	@Test
	void aNewEntryIsAnAdditionNotAQuantityChange() {
		UUID deck = newDeck(entry(nazgul, 2, null, 1));
		inTx(() -> service.saveVersion(deck, user, new SaveVersionRequest(null,
				List.of(entry(nazgul, 2, null, 1), entry(nazgul, 1, art(nazgul, "Khamul"), 2)), 1, null)));

		var diff = inTx(() -> service.diff(deck, user, 1, 2));
		assertThat(diff.changed()).isEmpty();
		assertThat(diff.added()).singleElement().satisfies(added -> {
			assertThat(added.copy()).isEqualTo(2);
			assertThat(added.quantity()).isEqualTo(1);
		});
		assertThat(diff.stats().totalDelta()).isEqualTo(1);
		assertThat(inTx(() -> service.versions(deck, user))).filteredOn(v -> v.versionNumber() == 2)
				.singleElement().satisfies(v -> {
					assertThat(v.added()).isEqualTo(1);
					assertThat(v.cardCount()).isEqualTo(3);
				});
	}

	@Test
	void changingOneEntrysArtLeavesTheOtherAlone() {
		UUID deck = newDeck(entry(nazgul, 1, null, 1), entry(nazgul, 1, null, 2));
		inTx(() -> service.saveVersion(deck, user, new SaveVersionRequest(null,
				List.of(entry(nazgul, 1, null, 1), entry(nazgul, 1, art(nazgul, "Khamul"), 2)), 1, null)));

		var diff = inTx(() -> service.diff(deck, user, 1, 2));
		assertThat(diff.printings()).singleElement().satisfies(change -> {
			assertThat(change.copy()).isEqualTo(2);
			assertThat(change.to()).isEqualTo("Custom: Khamul");
		});
		assertThat(diff.added()).isEmpty();
		assertThat(diff.removed()).isEmpty();
	}

	@Test
	void aTrashedVersionComesBackWithItsEntries() {
		UUID deck = newDeck(entry(sol, 1, null, 1));
		inTx(() -> service.saveVersion(deck, user, new SaveVersionRequest(null,
				List.of(entry(sol, 1, null, 1), entry(nazgul, 1, null, 1), entry(nazgul, 2, art(nazgul, "Khamul"), 2)), 1, null)));
		inTx(() -> service.saveVersion(deck, user, new SaveVersionRequest(null, List.of(entry(sol, 1, null, 1)), 2, null)));

		inTx(() -> service.deleteVersion(deck, user, 2));
		inTx(() -> {
			service.undoDeleteVersion(deck, user, 2);
			return null;
		});

		assertThat(cards(deck, 2)).filteredOn(line -> line.cardId().equals(nazgul))
				.extracting(line -> "#" + line.copy() + " x" + line.quantity() + (line.customPrintingId() != null ? " " + line.setName() : ""))
				.containsExactly("#1 x1", "#2 x2 Khamul");
	}
}
