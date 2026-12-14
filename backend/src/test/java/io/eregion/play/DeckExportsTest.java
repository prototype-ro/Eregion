package io.eregion.play;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import org.junit.jupiter.api.Test;

import io.eregion.play.LobbyRepository.ExportRow;
import io.eregion.play.LobbyRepository.SeatRow;
import io.eregion.play.PlayDtos.CardImage;
import io.eregion.play.PlayDtos.DeckExport;
import io.eregion.play.PlayDtos.ExportCard;

/** The deck export's pictures and grouping, and the invite codes. */
class DeckExportsTest {

	private static final String DELVER = "https://cards.scryfall.io/normal/front/1/1/11bf83bb-c95b-4b4f-9a56-ce7a1816307a.jpg?1689994333";
	private static final String DELVER_ART = "https://cards.scryfall.io/art_crop/front/1/1/11bf83bb-c95b-4b4f-9a56-ce7a1816307a.jpg?1689994333";

	private static ExportRow row(int seat, String name, String normal, String artCrop, boolean backFace, UUID custom) {
		return new ExportRow(seat, name, "mid", "51", 1, "main", normal, artCrop, backFace, custom);
	}

	@Test
	void aDoubleFacedCardsBackIsTheSameAddressWithBack() {
		assertThat(DeckExports.back(DELVER, true)).isEqualTo("https://cards.scryfall.io/normal/back/1/1/11bf83bb-c95b-4b4f-9a56-ce7a1816307a.jpg?1689994333");
		assertThat(DeckExports.back(DELVER, false)).isNull();
		assertThat(DeckExports.back("https://example.com/normal/front/x.jpg", true)).isNull();
		assertThat(DeckExports.back(null, true)).isNull();
	}

	@Test
	void aPrintedEntryShowsItsPrinting() {
		ExportCard card = DeckExports.card(row(0, "Delver of Secrets", DELVER, DELVER_ART, true, null));

		assertThat(card.setCode()).isEqualTo("mid");
		assertThat(card.collectorNumber()).isEqualTo("51");
		assertThat(card.image()).isEqualTo(new CardImage(DELVER, DELVER_ART, DeckExports.back(DELVER, true), false));
	}

	@Test
	void customArtReplacesTheFrontButKeepsTheRealPrintingAndBack() {
		UUID art = UUID.randomUUID();
		ExportCard card = DeckExports.card(row(0, "Delver of Secrets", DELVER, DELVER_ART, true, art));

		assertThat(card.setCode()).isEqualTo("mid");
		assertThat(card.collectorNumber()).isEqualTo("51");
		assertThat(card.image().custom()).isTrue();
		assertThat(card.image().normal()).isEqualTo("/api/custom-printings/" + art + "/image");
		assertThat(card.image().artCrop()).isEqualTo(card.image().normal());
		assertThat(card.image().back()).isEqualTo(DeckExports.back(DELVER, true));
	}

	@Test
	void aMissingArtCropIsNull() {
		assertThat(DeckExports.card(row(0, "Sol Ring", "https://cards.scryfall.io/normal/front/a.jpg", "", false, null)).image().artCrop()).isNull();
	}

	@Test
	void exportsAreGroupedBySeatAndSkipSeatsWithoutADeck() {
		UUID deckA = UUID.randomUUID();
		UUID deckC = UUID.randomUUID();
		List<SeatRow> seats = List.of(
				new SeatRow(0, UUID.randomUUID(), "A", deckA, "Deck A", true, UUID.randomUUID()),
				new SeatRow(1, UUID.randomUUID(), "B", null, null, false, null),
				new SeatRow(2, UUID.randomUUID(), "C", deckC, "Deck C", true, UUID.randomUUID()));
		List<ExportRow> rows = List.of(row(0, "Sol Ring", "n", "a", false, null), row(2, "Island", "n", "a", false, null),
				row(0, "Forest", "n", "a", false, null));

		List<DeckExport> exports = DeckExports.of(seats, rows, java.util.Map.of());

		assertThat(exports).extracting(DeckExport::seat).containsExactly(0, 2);
		assertThat(exports.get(0).deckId()).isEqualTo(deckA);
		assertThat(exports.get(0).cards()).extracting(ExportCard::name).containsExactly("Sol Ring", "Forest");
		assertThat(exports.get(1).cards()).extracting(ExportCard::name).containsExactly("Island");
	}

	@Test
	void eachExportCarriesTheSleeveAndPlaymatItsSeatShows() {
		UUID sleeve = UUID.randomUUID();
		List<SeatRow> seats = List.of(new SeatRow(0, UUID.randomUUID(), "A", UUID.randomUUID(), "Deck A", true, UUID.randomUUID()),
				new SeatRow(1, UUID.randomUUID(), "B", UUID.randomUUID(), "Deck B", true, UUID.randomUUID()));

		List<DeckExport> exports = DeckExports.of(seats, List.of(), java.util.Map.of(0, new LookRepository.Pair(sleeve, null)));

		assertThat(exports.get(0).sleeve()).isEqualTo("/api/play/looks/" + sleeve + "/image");
		assertThat(exports.get(0).playmat()).isNull();
		assertThat(exports.get(1).sleeve()).isNull();
		assertThat(exports.get(1).playmat()).isNull();
	}

	@Test
	void inviteCodesAreEightUnambiguousCharacters() {
		Set<String> seen = new HashSet<>();
		for (int i = 0; i < 10_000; i++) {
			String code = InviteCode.next();
			assertThat(code).hasSize(8).doesNotContainAnyWhitespaces().matches("[2-9A-HJ-NP-Za-km-z]{8}");
			assertThat(InviteCode.wellFormed(code)).isTrue();
			seen.add(code);
		}
		assertThat(seen).as("no repeats in 10 000 draws").hasSize(10_000);
	}

	@Test
	void malformedCodesAreRefusedBeforeTheDatabase() {
		assertThat(InviteCode.wellFormed(null)).isFalse();
		assertThat(InviteCode.wellFormed("abc")).isFalse();
		assertThat(InviteCode.wellFormed("abcdefgh9")).isFalse();
		assertThat(InviteCode.wellFormed("abcd0fgh")).as("0 is not in the alphabet").isFalse();
		assertThat(InviteCode.wellFormed("abcd-fgh")).isFalse();
		assertThat(InviteCode.wellFormed("abcdefgh")).isTrue();
	}
}
