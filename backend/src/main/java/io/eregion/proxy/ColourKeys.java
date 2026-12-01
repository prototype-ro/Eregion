package io.eregion.proxy;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import io.eregion.proxy.ProxyDtos.CardFacts;
import io.eregion.proxy.ProxyDtos.Pick;

/**
 * Colour keys the engine offers a card when the player picked no palette. Left alone, the model gives every card the deck's
 * habitual look (a blue-grey storm sky with an ember glow), and a whole deck reads as one picture repeated. Each key is three
 * named, saturated colours and a lighting recipe with a key light and a light of the opposite temperature; a card is offered the
 * keys that fit its colours and that the deck's other cards have used least.
 */
final class ColourKeys {

	/** @param fits the mana colours it suits, as WUBRG letters, C for colourless */
	record Key(String name, String colours, String light, String fits) {
	}

	static final List<Key> KEYS = List.of(
			new Key("Minas Morgul glow", "ghostly Morgul green, bone white, abyssal teal-black",
					"a blazing green glow pours up from below and behind the subject and floods the air, cold moonlight rims its edges, the shadows fall teal-black", "BU"),
			new Key("Mount Doom forge", "white-hot yellow, molten lava orange, ash blue",
					"molten light blazes up from below as the key, white-hot at its core; cold ash-blue daylight filters down through black smoke as the rim", "RBC"),
			new Key("Blood moon", "blood crimson, cold moonlight silver, pitch black",
					"a huge blood-crimson moon behind the subject as the backlight, a thin silver rim light on every edge, the front in deep shadow except the face", "BR"),
			new Key("Golden-hour betrayal", "low amber sunset gold, deep teal shadow, rose pink sky",
					"a low sun rakes in from one side as a hard warm key, long deep-teal shadows fill the other side, a rose-pink sky behind", "WRG"),
			new Key("Caradhras blizzard", "ice blue glow, snow white, ember orange",
					"cold overcast daylight as the key, snow bouncing blue-white light up into the faces, one small ember-orange point as the only warm light", "UW"),
			new Key("Lórien starlight", "silver starlight, Lórien gold, deep sapphire",
					"silver-blue starlight from above as the key, Lórien gold glowing from the leaves and the subject's jewellery, a deep sapphire night", "WGU"),
			new Key("Dead Marshes", "toxic acid green, sulphur yellow, black bog water",
					"pale-green corpse lights burn under the black water as the key from below, a low sulphur-yellow sky on the horizon as the rim", "BG"),
			new Key("Abyssal sea", "abyssal teal, bioluminescent cyan, storm-foam white",
					"bioluminescent cyan glows from the water and the creature as the key, white foam catches a cold sky light, the depths go teal-black", "U"),
			new Key("Lightning strike", "white-hot lightning, electric blue, pitch black",
					"a lightning bolt as the key, white-hot and hard, flashing electric blue on every wet surface, pitch-black sky between the flashes", "URC"),
			new Key("Burning dawn", "rose dawn pink, molten gold, cold slate blue",
					"a sunrise behind the scene as a warm backlight through smoke, molten gold on the edges it touches, cold slate-blue shadows on the near side", "WR"),
			new Key("Mirkwood gloom", "deep emerald, pale gold sunbeam, amber",
					"narrow shafts of pale gold sunlight cut down through a deep emerald canopy as the key, amber glints on silk, webs and eyes, the rest in green-black shade", "GB"),
			new Key("Harad noon", "burnt orange dust, turquoise sky, bleached bone white",
					"a harsh high sun as the key with short black shadows, burnt-orange dust haze glowing in the light, a turquoise sky", "RW"),
			new Key("Mithril deep", "mithril silver-white, deep sapphire, crystal cyan",
					"veins of mithril in black rock glow silver-white as the key, crystal-cyan reflections in still water, deep sapphire darkness around", "UWC"),
			new Key("Black sun", "black eclipsed sun, white-hot corona, deep crimson sky",
					"the sun eclipsed behind the subject, a white-hot corona as a rim light around its silhouette, the sky deep crimson around it", "BC"),
			new Key("Shire harvest blight", "harvest gold, rust red, sickly green",
					"warm late-afternoon sun as the key, rust-red and sickly-green blight in the fields catching it, long blue shadows", "GW"),
			new Key("Ithilien morning", "fresh spring green, clear sky blue, blood crimson",
					"clear morning sunlight as the key, green light bouncing off the leaves, one blood-crimson accent as the hottest point", "GW"));

	private static final Pattern PALETTE = Pattern.compile("([^.]*\\bpalette\\b[^.]*)", Pattern.CASE_INSENSITIVE);
	private static final int MAX_LISTED = 40;

	private ColourKeys() {
	}

	/** The keys to offer one card: those that fit its colours first, then the least used in the deck, varied from card to card. */
	static List<Key> offer(CardFacts card, List<Pick> others, int count) {
		String colours = card.colors() == null ? "" : card.colors().toUpperCase(Locale.ROOT);
		String seed = card.name() == null ? "" : card.name();
		return KEYS.stream()
				.sorted(Comparator.<Key>comparingInt(key -> fits(key, colours) ? 0 : 1)
						.thenComparingInt(key -> uses(key, others))
						.thenComparingInt(key -> Math.floorMod((seed + "|" + key.name()).hashCode(), 9973)))
				.limit(count)
				.toList();
	}

	private static boolean fits(Key key, String colours) {
		if (colours.isBlank()) {
			return true;
		}
		return colours.chars().anyMatch(colour -> key.fits().indexOf(colour) >= 0);
	}

	/** How many of the deck's other cards already use this key, read from the main colour named in their palettes. */
	static int uses(Key key, List<Pick> others) {
		String marker = key.colours().split(", ")[0].toLowerCase(Locale.ROOT);
		int count = 0;
		for (Pick other : others) {
			if (other.palette() != null && other.palette().toLowerCase(Locale.ROOT).contains(marker)) {
				count++;
			}
		}
		return count;
	}

	/** The sentence of a prompt that names its palette, or "" when it has none. */
	static String paletteClause(String prompt) {
		if (prompt == null) {
			return "";
		}
		Matcher matcher = PALETTE.matcher(prompt);
		return matcher.find() ? matcher.group(1).strip() : "";
	}

	/** The section that gives a card with no player palette its own colour key, against what the rest of the deck already uses. */
	static String section(CardFacts card, List<Pick> others) {
		var out = new StringBuilder("# Colour and light for this card (the player picked no palette)\n\n");
		out.append("A deck whose cards share one colour scheme reads as the same picture repeated. This card gets its own colour key: ")
				.append("saturated colour and high-contrast light built for it, never the same sky and palette as the cards before it.\n\n");
		var used = new ArrayList<String>();
		for (Pick other : others) {
			if (other.palette() != null && !other.palette().isBlank() && used.size() < MAX_LISTED) {
				used.add("- " + other.cardName() + ": " + other.palette().strip());
			}
		}
		if (used.isEmpty()) {
			out.append("No other card of the deck has a palette yet.\n\n");
		}
		else {
			out.append("Palettes the deck's other cards already use. This card's must clearly differ from every one of them, above all in its ")
					.append("main colour and its sky:\n").append(String.join("\n", used)).append("\n\n");
		}
		out.append("Build this card on one of these colour keys, the one that best fits its concept, its place and its mechanic. Name its three ")
				.append("colours in the palette clause as written, and light the scene the way its light line says:\n");
		for (Key key : offer(card, others, 3)) {
			out.append("- ").append(key.name()).append(": ").append(key.colours()).append(". Light: ").append(key.light()).append('\n');
		}
		out.append("\nIf none of them fits the concept, invent a key of your own that differs from every palette above, just as saturated and ")
				.append("with the same kind of light: a key light and a light of the opposite temperature. A faction's signature colour stays as one ")
				.append("small accent, never as the whole palette.\n\n");
		return out.toString();
	}
}
