package io.eregion.card;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.Test;

import io.eregion.support.PostgresTest;
import tools.jackson.databind.json.JsonMapper;

/** The printing picker's list, against a real database, with Scryfall faked. */
class PrintingServiceTest extends PostgresTest {

	private static final JsonMapper JSON = JsonMapper.builder().build();

	/** Answers every printings search with the same printings and counts the searches. */
	static class FakeScryfall extends ScryfallClient {

		final List<String> searches = new ArrayList<>();
		final List<ScryfallCard> answer;

		FakeScryfall(List<ScryfallCard> answer) {
			super("eregion-test", 0);
			this.answer = answer;
		}

		@Override
		public List<ScryfallCard> printings(String exactName, int max) {
			searches.add(exactName);
			return answer;
		}
	}

	private static ScryfallCard printing(String set, String number) {
		return JSON.readValue("{\"id\":\"" + UUID.randomUUID() + "\",\"name\":\"Island\",\"set\":\"" + set + "\",\"collector_number\":\"" + number
				+ "\",\"released_at\":\"2020-01-01\"}", ScryfallCard.class);
	}

	private static UUID card(String name) {
		return jdbc.sql("INSERT INTO cards (scryfall_id, name, type_line, primary_type) VALUES (gen_random_uuid(), :n, 'Basic Land — Island', 'Land') RETURNING id")
				.param("n", name).query(UUID.class).single();
	}

	@Test
	void aCardWithOnlyAPinnedPrintingStoredStillGetsEveryPrinting() {
		UUID island = card("Island " + UUID.randomUUID());
		// A printing a deck pins, stored and stamped just now by the price refresh or by copying a deck, without the rest of the list.
		jdbc.sql("INSERT INTO card_printings (scryfall_id, card_id, set_code, fetched_at) VALUES (gen_random_uuid(), :card, 'ltr', now())")
				.param("card", island).update();
		var scryfall = new FakeScryfall(List.of(printing("one", "1"), printing("two", "2"), printing("three", "3")));
		var service = new PrintingService(new CardRepository(jdbc), new PrintingRepository(jdbc), scryfall);

		assertThat(service.forCard(island)).extracting(Printing::setCode).containsExactlyInAnyOrder("ltr", "one", "two", "three");
		assertThat(scryfall.searches).hasSize(1);

		// The list is fresh now, so the next picker opens from the database.
		service.forCard(island);
		assertThat(scryfall.searches).hasSize(1);
	}

	@Test
	void aFailedFetchIsTriedAgainNextTime() {
		UUID island = card("Island " + UUID.randomUUID());
		var failing = new FakeScryfall(List.of()) {
			@Override
			public List<ScryfallCard> printings(String exactName, int max) {
				searches.add(exactName);
				throw new IllegalStateException("Scryfall is down");
			}
		};
		var service = new PrintingService(new CardRepository(jdbc), new PrintingRepository(jdbc), failing);

		assertThat(service.forCard(island)).isEmpty();
		service.forCard(island);
		assertThat(failing.searches).hasSize(2);
	}
}
