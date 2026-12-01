package io.eregion.card;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;

import tools.jackson.databind.json.JsonMapper;

class ScryfallPrintingsTest {

	private static final JsonMapper JSON = JsonMapper.builder().build();

	private static ScryfallCard card(String id, String set) {
		String idField = id == null ? "" : "\"id\":\"" + id + "\",";
		return JSON.readValue("{" + idField + "\"name\":\"Mox Amber\",\"set\":\"" + set + "\"}", ScryfallCard.class);
	}

	private static ScryfallList page(String next, ScryfallCard... cards) {
		return new ScryfallList(List.of(cards), next != null, next, null);
	}

	@Test
	void asksForEveryLanguageScryfallShowsByDefault() {
		// The Hobbit's runic Mox Amber exists only in Dwarvish ("dw"); a lang:en filter hid it.
		assertThat(ScryfallClient.printingsQuery("Mox Amber")).isEqualTo("!\"Mox Amber\" game:paper");
		assertThat(ScryfallClient.printingsQuery("Mox Amber")).doesNotContain("lang:");
	}

	@Test
	void quotesInANameCannotBreakTheExactMatch() {
		assertThat(ScryfallClient.printingsQuery(" \"Ach! Hans, Run!\" ")).isEqualTo("!\"Ach! Hans, Run!\" game:paper");
	}

	@Test
	void followsEveryPageInsteadOfStoppingAtTheFirst() {
		Map<String, ScryfallList> later = Map.of(
				"p2", page("p3", card("00000000-0000-0000-0000-000000000003", "c")),
				"p3", page(null, card("00000000-0000-0000-0000-000000000004", "d")));
		List<String> asked = new ArrayList<>();

		List<ScryfallCard> found = ScryfallClient.collectPages(
				page("p2", card("00000000-0000-0000-0000-000000000001", "a"), card("00000000-0000-0000-0000-000000000002", "b")),
				next -> {
					asked.add(next);
					return later.get(next);
				},
				1000);

		assertThat(found).extracting(ScryfallCard::set).containsExactly("a", "b", "c", "d");
		assertThat(asked).containsExactly("p2", "p3");
	}

	@Test
	void stopsAtTheLimitWithoutFetchingMorePages() {
		List<String> asked = new ArrayList<>();

		List<ScryfallCard> found = ScryfallClient.collectPages(
				page("p2", card("00000000-0000-0000-0000-000000000001", "a"), card("00000000-0000-0000-0000-000000000002", "b")),
				next -> {
					asked.add(next);
					return page(null, card("00000000-0000-0000-0000-000000000003", "c"));
				},
				2);

		assertThat(found).extracting(ScryfallCard::set).containsExactly("a", "b");
		assertThat(asked).isEmpty();
	}

	@Test
	void noMatchesAndCardsWithoutAnIdGiveNothing() {
		assertThat(ScryfallClient.collectPages(null, next -> null, 10)).isEmpty();
		assertThat(ScryfallClient.collectPages(page(null, card(null, "x")), next -> null, 10)).isEmpty();
	}
}
