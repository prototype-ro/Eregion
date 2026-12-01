package io.eregion.card;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;

import org.junit.jupiter.api.Test;

import io.eregion.card.ScryfallCard.Face;
import io.eregion.card.ScryfallCard.ImageUris;

class ScryfallMapperTest {

	@Test
	void groupsCardsByTheirPrimaryType() {
		assertThat(ScryfallMapper.primaryType("Legendary Creature — Phyrexian Angel Horror")).isEqualTo("Creature");
		assertThat(ScryfallMapper.primaryType("Artifact Creature — Golem")).isEqualTo("Creature");
		assertThat(ScryfallMapper.primaryType("Enchantment Creature — God")).isEqualTo("Creature");
		assertThat(ScryfallMapper.primaryType("Legendary Planeswalker — Jace")).isEqualTo("Planeswalker");
		assertThat(ScryfallMapper.primaryType("Kindred Instant — Elf")).isEqualTo("Instant");
		assertThat(ScryfallMapper.primaryType("Sorcery")).isEqualTo("Sorcery");
		assertThat(ScryfallMapper.primaryType("Legendary Artifact")).isEqualTo("Artifact");
		assertThat(ScryfallMapper.primaryType("Enchantment — Aura")).isEqualTo("Enchantment");
	}

	@Test
	void landsWinOverOtherTypes() {
		assertThat(ScryfallMapper.primaryType("Basic Land — Forest")).isEqualTo("Land");
		assertThat(ScryfallMapper.primaryType("Artifact Land")).isEqualTo("Land");
		assertThat(ScryfallMapper.primaryType("Land Creature — Forest Dryad")).isEqualTo("Land");
	}

	@Test
	void doubleFacedCardsUseTheFrontFaceOnly() {
		assertThat(ScryfallMapper.primaryType("Creature — Human Werewolf // Creature — Werewolf"))
				.isEqualTo("Creature");
		assertThat(ScryfallMapper.primaryType("Creature — Elder // Land")).isEqualTo("Creature");
	}

	@Test
	void unknownTypesFallBackToOther() {
		assertThat(ScryfallMapper.primaryType("Conspiracy")).isEqualTo("Other");
	}

	@Test
	void colorsAreWrittenInWubrgOrder() {
		assertThat(ScryfallMapper.colorString(List.of("B", "W", "G", "U"))).isEqualTo("WUBG");
		assertThat(ScryfallMapper.colorString(List.of())).isEmpty();
		assertThat(ScryfallMapper.colorString(null)).isEmpty();
	}

	@Test
	void mapsASingleFacedCard() {
		ScryfallCard source = new ScryfallCard(
				"d0d33d52-3d28-4635-b985-51e126289259", "Atraxa, Praetors' Voice", "{G}{W}{U}{B}", 4.0,
				"Legendary Creature — Phyrexian Angel Horror", List.of("W", "U", "B", "G"),
				List.of("W", "U", "B", "G"), "Flying", "c16", "Commander 2016", "10", "2016-11-11", "mythic",
				"Victor Adame Minguez", new ScryfallCard.Prices("12.50", null, null),
				new ImageUris("small.jpg", "normal.jpg", "art.jpg"), null, java.util.Map.of("commander", "legal"), null, null);

		Card card = ScryfallMapper.toCard(source);

		assertThat(card.name()).isEqualTo("Atraxa, Praetors' Voice");
		assertThat(card.manaValue()).isEqualTo(4.0);
		assertThat(card.primaryType()).isEqualTo("Creature");
		assertThat(card.colorIdentity()).isEqualTo("WUBG");
		assertThat(card.imageArtCrop()).isEqualTo("art.jpg");
		assertThat(card.priceUsd()).isEqualTo(12.5);
		assertThat(card.setName()).isEqualTo("Commander 2016");
		assertThat(card.collectorNumber()).isEqualTo("10");
	}

	@Test
	void priceFallsBackToFoilThenNothing() {
		assertThat(ScryfallMapper.price(new ScryfallCard.Prices(null, "3.20", null))).isEqualTo(3.2);
		assertThat(ScryfallMapper.price(new ScryfallCard.Prices("", null, "9.99"))).isEqualTo(9.99);
		assertThat(ScryfallMapper.price(new ScryfallCard.Prices(null, null, null))).isNull();
		assertThat(ScryfallMapper.price(null)).isNull();
	}

	@Test
	void mapsAPrintingFromAnyFace() {
		ScryfallCard source = new ScryfallCard(
				"22222222-2222-2222-2222-222222222222", "Sol Ring", "{1}", 1.0, "Artifact", List.of(), List.of(),
				"{T}: Add {C}{C}.", "cmd", "Commander 2011", "250", "2011-06-17", "uncommon", "Mark Tedin",
				new ScryfallCard.Prices("1.10", null, null), new ImageUris("s.jpg", "n.jpg", "a.jpg"), null, null, null, null);
		java.util.UUID cardId = java.util.UUID.randomUUID();

		Printing printing = ScryfallMapper.toPrinting(source, cardId);

		assertThat(printing.cardId()).isEqualTo(cardId);
		assertThat(printing.setCode()).isEqualTo("cmd");
		assertThat(printing.releasedAt()).isEqualTo("2011-06-17");
		assertThat(printing.priceUsd()).isEqualTo(1.1);
	}

	@Test
	void mapsADoubleFacedCardFromItsFrontFace() {
		Face front = new Face("Delver of Secrets", "{U}", "Creature — Human Wizard", "At the beginning...",
				"Artist One", new ImageUris("s.jpg", "n.jpg", "a.jpg"), "1", "1");
		Face back = new Face("Insectile Aberration", "", "Creature — Human Insect", "Flying", "Artist One", null, "3", "2");
		ScryfallCard source = new ScryfallCard(
				"11111111-1111-1111-1111-111111111111", "Delver of Secrets // Insectile Aberration", null, 1.0, null,
				List.of(), List.of("U"), null, "isd", "Innistrad", "51", "2011-09-30", "common", null, null, null,
				List.of(front, back), java.util.Map.of("commander", "banned"), null, null);

		Card card = ScryfallMapper.toCard(source);

		assertThat(card.manaCost()).isEqualTo("{U}");
		assertThat(card.typeLine()).isEqualTo("Creature — Human Wizard");
		assertThat(card.primaryType()).isEqualTo("Creature");
		assertThat(card.artist()).isEqualTo("Artist One");
		assertThat(card.imageSmall()).isEqualTo("s.jpg");
		assertThat(card.power()).isEqualTo("1");
		assertThat(card.toughness()).isEqualTo("1");
	}

	@Test
	void onlyFacesWithTheirOwnPicturesCountAsABackFace() {
		ImageUris art = new ImageUris("s.jpg", "n.jpg", "a.jpg");
		Face delver = new Face("Delver of Secrets", "{U}", "Creature — Human Wizard", "", "Artist One", art, "1", "1");
		Face aberration = new Face("Insectile Aberration", "", "Creature — Human Insect", "Flying", "Artist One", art, "3", "2");
		ScryfallCard transform = new ScryfallCard(
				"66666666-6666-6666-6666-666666666666", "Delver of Secrets // Insectile Aberration", null, 1.0, null,
				List.of("U"), List.of("U"), null, "isd", "Innistrad", "51", "2011-09-30", "common", null,
				null, null, List.of(delver, aberration), java.util.Map.of("commander", "legal"), null, null);
		Face fire = new Face("Fire", "{1}{R}", "Instant", "", "Artist One", null, null, null);
		Face ice = new Face("Ice", "{1}{U}", "Instant", "", "Artist One", null, null, null);
		ScryfallCard split = new ScryfallCard(
				"77777777-7777-7777-7777-777777777777", "Fire // Ice", "{1}{R} // {1}{U}", 2.0, "Instant // Instant",
				List.of("R", "U"), List.of("R", "U"), null, "apc", "Apocalypse", "131", "2001-06-04", "uncommon", "Artist One",
				null, art, List.of(fire, ice), java.util.Map.of("commander", "legal"), null, null);

		assertThat(ScryfallMapper.toCard(transform).hasBackFace()).isTrue();
		assertThat(ScryfallMapper.toCard(split).hasBackFace()).isFalse();
		assertThat(ScryfallMapper.toCard(withLegalities(java.util.Map.of("commander", "legal"))).hasBackFace()).isFalse();
	}

	@Test
	void aSplitCardKeepsBothFacesOracleText() {
		Face fire = new Face("Fire", "{1}{R}", "Instant", "Fire deals 2 damage divided as you choose among one or two targets.",
				"Artist One", null, null, null);
		Face ice = new Face("Ice", "{1}{U}", "Instant", "Tap target permanent.\nDraw a card.", "Artist One", null, null, null);
		ScryfallCard source = new ScryfallCard(
				"55555555-5555-5555-5555-555555555555", "Fire // Ice", "{1}{R} // {1}{U}", 2.0, "Instant // Instant",
				List.of("R", "U"), List.of("R", "U"), null, "apc", "Apocalypse", "131", "2001-06-04", "uncommon", "Edward P. Beard, Jr.",
				null, null, List.of(fire, ice), java.util.Map.of("commander", "legal"), null, null);

		Card card = ScryfallMapper.toCard(source);

		assertThat(card.oracleText()).isEqualTo(
				"Fire deals 2 damage divided as you choose among one or two targets.\n // \nTap target permanent.\nDraw a card.");
		assertThat(card.typeLine()).isEqualTo("Instant // Instant");
		assertThat(card.manaCost()).isEqualTo("{1}{R} // {1}{U}");
	}

	@Test
	void aTransformCardOnlyUsesTheFrontFacesOracleText() {
		Face front = new Face("Delver of Secrets", "{U}", "Creature — Human Wizard", "At the beginning...",
				"Artist One", new ImageUris("s.jpg", "n.jpg", "a.jpg"), "1", "1");
		Face back = new Face("Insectile Aberration", "", "Creature — Human Insect", "Flying", "Artist One", null, "3", "2");
		ScryfallCard source = new ScryfallCard(
				"11111111-1111-1111-1111-111111111112", "Delver of Secrets // Insectile Aberration", null, 1.0, null,
				List.of(), List.of("U"), null, "isd", "Innistrad", "51", "2011-09-30", "common", null, null, null,
				List.of(front, back), java.util.Map.of("commander", "legal"), null, null);

		Card card = ScryfallMapper.toCard(source);

		assertThat(card.oracleText()).isEqualTo("At the beginning...");
	}

	@Test
	void commanderLegalityIsReadFromScryfallAndUnknownWhenMissing() {
		assertThat(ScryfallMapper.commanderLegality(withLegalities(java.util.Map.of("commander", "legal")))).isEqualTo("legal");
		assertThat(ScryfallMapper.commanderLegality(withLegalities(java.util.Map.of("commander", "banned")))).isEqualTo("banned");
		assertThat(ScryfallMapper.commanderLegality(withLegalities(java.util.Map.of("commander", "not_legal")))).isEqualTo("not_legal");
		assertThat(ScryfallMapper.commanderLegality(withLegalities(java.util.Map.of("commander", "restricted")))).isEqualTo("legal");
		assertThat(ScryfallMapper.commanderLegality(withLegalities(java.util.Map.of("modern", "legal")))).isEqualTo("unknown");
		assertThat(ScryfallMapper.commanderLegality(withLegalities(null))).isEqualTo("unknown");
	}

	@Test
	void mapsPowerAndToughness() {
		ScryfallCard source = new ScryfallCard(
				"44444444-4444-4444-4444-444444444444", "Grizzly Bears", "{1}{G}", 2.0, "Creature — Bear",
				List.of("G"), List.of("G"), "", "", "", "", "2000-01-01", "common", "", null, null, null,
				java.util.Map.of(), "2", "2");

		Card card = ScryfallMapper.toCard(source);

		assertThat(card.power()).isEqualTo("2");
		assertThat(card.toughness()).isEqualTo("2");
	}

	private static ScryfallCard withLegalities(java.util.Map<String, String> legalities) {
		return new ScryfallCard("33333333-3333-3333-3333-333333333333", "X", "", 0.0, "Instant", List.of(), List.of(), "", "s", "S", "1",
				"2020-01-01", "common", "A", null, null, null, legalities, null, null);
	}
}
