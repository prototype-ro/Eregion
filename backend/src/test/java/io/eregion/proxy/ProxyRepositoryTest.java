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

		proxies.record(deck, card, Mode.RESKIN, null, draft("w", "first"), "fake");
		UUID treatment = proxies.treatment(deck, card).orElseThrow().id();
		assertThat(proxies.treatment(deck, card).orElseThrow().confirmed()).isFalse();

		proxies.confirm(treatment, true);
		assertThat(proxies.treatment(deck, card).orElseThrow().confirmed()).isTrue();
		assertThat(proxies.treatments(deck)).allMatch(ProxyDtos.Treatment::confirmed);

		proxies.record(deck, card, Mode.RESKIN, "darker", draft("w", "second"), "fake");
		assertThat(proxies.treatment(deck, card).orElseThrow().confirmed()).isFalse();
	}

	@Test
	void approvedDesignsComeFromTheOtherCardsOnly() {
		var proxies = new ProxyRepository(jdbc);
		UUID deck = deck();
		UUID approved = card("Approved " + UUID.randomUUID());
		UUID unapproved = card("Unapproved " + UUID.randomUUID());
		UUID asking = card("Asking " + UUID.randomUUID());

		proxies.record(deck, approved, Mode.RESKIN, null, draft("a dark king", "a dark king on an iron throne"), "fake");
		proxies.confirm(proxies.treatment(deck, approved).orElseThrow().id(), true);
		proxies.record(deck, unapproved, Mode.RESKIN, null, draft("w", "not approved"), "fake");
		proxies.record(deck, asking, Mode.RESKIN, null, draft("w", "the asking card"), "fake");
		proxies.confirm(proxies.treatment(deck, asking).orElseThrow().id(), true);

		var designs = proxies.designs(deck, asking, 12);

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
			proxies.addNote(deck, card, "REJECT", "reason " + i, "prompt " + i);
		}

		assertThat(proxies.notes(deck, card, 3)).extracting(ProxyDtos.CardNote::note).containsExactly("reason 3", "reason 4", "reason 5");
		assertThat(proxies.notes(deck, card, 3).get(0).prompt()).isEqualTo("prompt 3");
	}

	@Test
	void reasonsThatKeepComingBackAcrossCardsAreFound() {
		var proxies = new ProxyRepository(jdbc);
		UUID deck = deck();
		UUID one = card("One " + UUID.randomUUID());
		UUID two = card("Two " + UUID.randomUUID());
		proxies.addNote(deck, one, "REJECT", "Too generic", null);
		proxies.addNote(deck, two, "REJECT", "too generic", null);
		proxies.addNote(deck, two, "REJECT", "too generic", null);
		proxies.addNote(deck, two, "REJECT", "wrong character", null);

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

		proxies.record(deck, card, Mode.RESKIN, null, new Draft(null, new Character("T", "w", "r", "o", "s"), "a king --ar 5:7", parts), "fake");

		assertThat(proxies.treatment(deck, card).orElseThrow().current().parts()).isEqualTo(parts);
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
}
