package io.eregion.proxy;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.UUID;

import org.junit.jupiter.api.Test;

import io.eregion.proxy.ProxyDtos.Character;
import io.eregion.proxy.ProxyDtos.Draft;
import io.eregion.proxy.ProxyDtos.Lesson;
import io.eregion.proxy.ProxyDtos.Mode;
import io.eregion.proxy.ProxyDtos.Parts;
import io.eregion.support.PostgresTest;

/** The deck's art memory in the real tables: approvals, standing rules, lessons and approved designs. */
class ProxyRepositoryTest extends PostgresTest {

	private static UUID deck() {
		UUID owner = jdbc.sql("INSERT INTO users (email, password_hash, display_name) VALUES (:e, 'x', 'x') RETURNING id")
				.param("e", "proxy-" + UUID.randomUUID() + "@example.com").query(UUID.class).single();
		return jdbc.sql("INSERT INTO decks (owner_id, name) VALUES (:o, 'Proxy deck') RETURNING id").param("o", owner).query(UUID.class).single();
	}

	private static UUID card(String name) {
		return jdbc.sql("INSERT INTO cards (scryfall_id, name, type_line, primary_type) VALUES (gen_random_uuid(), :n, 'Creature', 'Creature') RETURNING id")
				.param("n", name).query(UUID.class).single();
	}

	private static Draft draft(String who, String prompt) {
		return new Draft(null, new Character("T", who, "r", "o", "s"), prompt);
	}

	@Test
	void anApprovalLastsUntilTheCurrentGenerationChanges() {
		var proxies = new ProxyRepository(jdbc);
		UUID deck = deck();
		UUID card = card("Approval Card " + UUID.randomUUID());

		proxies.record(deck, card, 1, Mode.RESKIN, null, draft("w", "first"), "fake");
		UUID treatment = proxies.treatment(deck, card, 1).orElseThrow().id();
		assertThat(proxies.treatment(deck, card, 1).orElseThrow().confirmed()).isFalse();

		proxies.confirm(treatment, true);
		assertThat(proxies.treatment(deck, card, 1).orElseThrow().confirmed()).isTrue();
		assertThat(proxies.treatments(deck)).allMatch(ProxyDtos.Treatment::confirmed);

		proxies.record(deck, card, 1, Mode.RESKIN, "darker", draft("w", "second"), "fake");
		assertThat(proxies.treatment(deck, card, 1).orElseThrow().confirmed()).isFalse();
	}

	@Test
	void approvedDesignsComeFromTheOtherCardsOnly() {
		var proxies = new ProxyRepository(jdbc);
		UUID deck = deck();
		UUID approved = card("Approved " + UUID.randomUUID());
		UUID unapproved = card("Unapproved " + UUID.randomUUID());
		UUID asking = card("Asking " + UUID.randomUUID());

		proxies.record(deck, approved, 1, Mode.RESKIN, null, draft("a dark king", "a dark king on an iron throne"), "fake");
		proxies.confirm(proxies.treatment(deck, approved, 1).orElseThrow().id(), true);
		proxies.record(deck, unapproved, 1, Mode.RESKIN, null, draft("w", "not approved"), "fake");
		proxies.record(deck, asking, 1, Mode.RESKIN, null, draft("w", "the asking card"), "fake");
		proxies.confirm(proxies.treatment(deck, asking, 1).orElseThrow().id(), true);

		var designs = proxies.designs(deck, asking, 1, 12);

		assertThat(designs).hasSize(1);
		assertThat(designs.get(0).who()).isEqualTo("a dark king");
		assertThat(designs.get(0).prompt()).isEqualTo("a dark king on an iron throne");
	}

	@Test
	void aCardsThreadKeepsItsLastEntriesOldestFirst() {
		var proxies = new ProxyRepository(jdbc);
		UUID deck = deck();
		UUID card = card("Thread " + UUID.randomUUID());
		for (int i = 1; i <= 5; i++) {
			proxies.addNote(deck, card, 1, "REJECT", "reason " + i, "prompt " + i);
		}

		assertThat(proxies.notes(deck, card, 1, 3)).extracting(ProxyDtos.CardNote::note).containsExactly("reason 3", "reason 4", "reason 5");
		assertThat(proxies.notes(deck, card, 1, 3).get(0).prompt()).isEqualTo("prompt 3");
	}

	@Test
	void reasonsThatKeepComingBackAcrossCardsAreFound() {
		var proxies = new ProxyRepository(jdbc);
		UUID deck = deck();
		UUID one = card("One " + UUID.randomUUID());
		UUID two = card("Two " + UUID.randomUUID());
		proxies.addNote(deck, one, 1, "REJECT", "Too generic", null);
		proxies.addNote(deck, two, 1, "REJECT", "too generic", null);
		proxies.addNote(deck, two, 1, "REJECT", "too generic", null);
		proxies.addNote(deck, two, 1, "REJECT", "wrong character", null);

		assertThat(proxies.recurringReasons(deck, 3)).hasSize(1).allMatch(r -> r.equalsIgnoreCase("too generic"));
		assertThat(proxies.recurringReasons(deck, 2)).hasSize(1);
	}

	@Test
	void theLibraryKeepsOneDesignPerNameInAnyCase() {
		var proxies = new ProxyRepository(jdbc);
		UUID deck = deck();
		proxies.saveCharacter(deck, "Gríma", "Men", "first design");
		proxies.saveCharacter(deck, "GRÍMA", null, "second design");

		assertThat(proxies.characters(deck)).hasSize(1).first().satisfies(c -> {
			assertThat(c.name()).isEqualTo("GRÍMA");
			assertThat(c.design()).isEqualTo("second design");
		});
		assertThat(proxies.deleteCharacter(deck(), proxies.characters(deck).get(0).id())).isFalse();
		assertThat(proxies.deleteCharacter(deck, proxies.characters(deck).get(0).id())).isTrue();
	}

	@Test
	void aGenerationKeepsItsParts() {
		var proxies = new ProxyRepository(jdbc);
		UUID deck = deck();
		UUID card = card("Parts " + UUID.randomUUID());
		var parts = new Parts("a king", "seated", "a wood", "ember", "red, grey", "low");

		proxies.record(deck, card, 1, Mode.RESKIN, null, new Draft(null, new Character("T", "w", "r", "o", "s"), "a king --ar 5:7", parts), "fake");

		assertThat(proxies.treatment(deck, card, 1).orElseThrow().current().parts()).isEqualTo(parts);
	}

	@Test
	void rulesAndLessonsBelongToTheirDeck() {
		var proxies = new ProxyRepository(jdbc);
		UUID deck = deck();
		UUID other = deck();

		proxies.saveArtRules(deck, "  Never add --v.  ");
		proxies.addLesson(deck, "Too gigantic: state human size.");
		proxies.addLesson(deck, "Negation draws the thing: use --no.");

		assertThat(proxies.artRules(deck)).isEqualTo("Never add --v.");
		assertThat(proxies.artRules(other)).isNull();
		assertThat(proxies.lessons(deck)).extracting(Lesson::lesson)
				.containsExactly("Too gigantic: state human size.", "Negation draws the thing: use --no.");
		assertThat(proxies.lessons(other)).isEmpty();

		UUID first = proxies.lessons(deck).get(0).id();
		assertThat(proxies.deleteLesson(other, first)).isFalse();
		assertThat(proxies.deleteLesson(deck, first)).isTrue();
		assertThat(proxies.lessons(deck)).hasSize(1);

		proxies.saveArtRules(deck, " ");
		assertThat(proxies.artRules(deck)).isNull();
	}

	@Test
	void eachEntryOfACardHasItsOwnThread() {
		var proxies = new ProxyRepository(jdbc);
		UUID deck = deck();
		UUID nazgul = card("Nazgul " + UUID.randomUUID());

		proxies.record(deck, nazgul, 1, Mode.NICKNAME, null, draft("the Witch-king", "the Witch-king on a fell beast"), "fake");
		proxies.confirm(proxies.treatment(deck, nazgul, 1).orElseThrow().id(), true);
		proxies.record(deck, nazgul, 2, Mode.NICKNAME, null, draft("Khamul", "Khamul in the east"), "fake");
		proxies.addNote(deck, nazgul, 2, "REJECT", "too much like the first", null);

		assertThat(proxies.treatment(deck, nazgul, 1).orElseThrow().current().prompt()).isEqualTo("the Witch-king on a fell beast");
		assertThat(proxies.treatment(deck, nazgul, 2).orElseThrow().current().prompt()).isEqualTo("Khamul in the east");
		assertThat(proxies.treatment(deck, nazgul, 2).orElseThrow().copy()).isEqualTo(2);
		assertThat(proxies.treatments(deck)).extracting(ProxyDtos.Treatment::copy).containsExactly(1, 2);
		assertThat(proxies.notes(deck, nazgul, 1, 10)).isEmpty();
		assertThat(proxies.notes(deck, nazgul, 2, 10)).hasSize(1);
		// The second entry sees the first one's approved design, so it can be told apart from it.
		assertThat(proxies.designs(deck, nazgul, 2, 12)).extracting(ProxyDtos.Design::who).containsExactly("the Witch-king");
		assertThat(proxies.designs(deck, nazgul, 1, 12)).isEmpty();
		assertThat(proxies.picks(deck, nazgul, 2)).hasSize(1);
	}
}
