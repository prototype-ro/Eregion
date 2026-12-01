package io.eregion.proxy;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.HashSet;
import java.util.List;

import org.junit.jupiter.api.Test;

import io.eregion.proxy.ColourKeys.Key;
import io.eregion.proxy.ProxyDtos.CardFacts;
import io.eregion.proxy.ProxyDtos.Pick;

class ColourKeysTest {

	private static CardFacts card(String name, String colors) {
		return new CardFacts(name, "{1}{U}", "Creature — Human Wizard", colors, "Flash");
	}

	@Test
	void everyKeyHasThreeNamedColoursAndALightRecipe() {
		var names = new HashSet<String>();
		for (Key key : ColourKeys.KEYS) {
			assertThat(key.colours().split(", ")).hasSize(3);
			assertThat(key.light()).isNotBlank();
			assertThat(key.fits()).matches("[WUBRGC]+");
			assertThat(names.add(key.name())).as(key.name()).isTrue();
		}
		assertThat(ColourKeys.KEYS).hasSizeGreaterThanOrEqualTo(12);
	}

	@Test
	void theOfferPrefersKeysThatFitTheCardsColours() {
		List<Key> offer = ColourKeys.offer(card("Snapcaster Mage", "U"), List.of(), 3);
		assertThat(offer).hasSize(3).allSatisfy(key -> assertThat(key.fits()).contains("U"));
	}

	@Test
	void aKeyAnotherCardAlreadyUsesIsOfferedLast() {
		Key used = ColourKeys.offer(card("Snapcaster Mage", "U"), List.of(), 1).get(0);
		var others = List.of(new Pick("Other", null, null, null, "A " + used.colours() + " palette."));
		assertThat(ColourKeys.offer(card("Snapcaster Mage", "U"), others, 3)).doesNotContain(used);
	}

	@Test
	void differentCardsOfTheSameColourGetDifferentOffers() {
		var offers = new HashSet<List<Key>>();
		for (String name : List.of("Snapcaster Mage", "Hullbreaker Horror", "Herald of Secret Streams", "Opt", "Counterspell", "Brainstorm")) {
			offers.add(ColourKeys.offer(card(name, "U"), List.of(), 3));
		}
		assertThat(offers).hasSizeGreaterThan(1);
	}

	@Test
	void aColourlessCardIsOfferedAnyKey() {
		assertThat(ColourKeys.offer(card("Sol Ring", ""), List.of(), 3)).hasSize(3);
	}

	@Test
	void thePaletteClauseIsFoundInAPrompt() {
		assertThat(ColourKeys.paletteClause("A wizard on a tower. Ice blue, ember orange, obsidian black palette. Wide shot."))
				.isEqualTo("Ice blue, ember orange, obsidian black palette");
		assertThat(ColourKeys.paletteClause("A wizard with no colours named.")).isEmpty();
	}

	@Test
	void theSectionListsTheDecksPalettesAndTheOfferedKeys() {
		var others = List.of(new Pick("Toxrill, the Corrosive", "Sauron, Blight of the Dead", null, null, "storm navy, ember orange, black"));
		String section = ColourKeys.section(card("Snapcaster Mage", "U"), others);
		assertThat(section).contains("# Colour and light for this card").contains("Toxrill, the Corrosive: storm navy, ember orange, black");
		for (Key key : ColourKeys.offer(card("Snapcaster Mage", "U"), others, 3)) {
			assertThat(section).contains(key.name()).contains(key.colours());
		}
	}
}
