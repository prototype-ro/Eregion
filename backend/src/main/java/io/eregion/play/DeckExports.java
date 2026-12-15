package io.eregion.play;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import io.eregion.play.LobbyRepository.ExportRow;
import io.eregion.play.LobbyRepository.SeatRow;
import io.eregion.play.LookRepository.Pair;
import io.eregion.play.PlayDtos.CardImage;
import io.eregion.play.PlayDtos.DeckExport;
import io.eregion.play.PlayDtos.ExportCard;

/** Turns the stored deck entries of a started game into the export the engine reads. */
final class DeckExports {

	private static final String SCRYFALL_IMAGES = "https://cards.scryfall.io/";

	private DeckExports() {
	}

	/** One export per seat that plays with a deck, in seat order, with the sleeve and playmat each seat shows. */
	static List<DeckExport> of(List<SeatRow> seats, List<ExportRow> rows, Map<Integer, Pair> looks) {
		Map<Integer, List<ExportCard>> bySeat = new LinkedHashMap<>();
		for (ExportRow row : rows) {
			bySeat.computeIfAbsent(row.seat(), seat -> new ArrayList<>()).add(card(row));
		}
		return seats.stream()
				.filter(seat -> seat.deckId() != null && seat.deckVersionId() != null)
				.map(seat -> {
					Pair look = looks.getOrDefault(seat.seat(), NO_LOOK);
					return new DeckExport(seat.seat(), seat.deckId(), seat.deckName(), List.copyOf(bySeat.getOrDefault(seat.seat(), List.of())),
							lookUrl(look.sleeveId()), lookUrl(look.playmatId()));
				})
				.toList();
	}

	static final Pair NO_LOOK = new Pair(null, null);

	/** Where a sleeve or playmat is served; null for none. */
	static String lookUrl(UUID id) {
		return id == null ? null : "/api/play/looks/" + id + "/image";
	}

	/**
	 * Custom art replaces the front picture (and the art crop, as everywhere else on the site); the card's back, when it
	 * has one, stays the real printing's back.
	 */
	static ExportCard card(ExportRow row) {
		UUID custom = row.customPrintingId();
		String customUrl = custom == null ? null : "/api/custom-printings/" + custom + "/image";
		CardImage image = new CardImage(
				custom != null ? customUrl : row.printedNormal(),
				custom != null ? customUrl : blankToNull(row.printedArtCrop()),
				back(row.printedNormal(), row.hasBackFace()),
				custom != null);
		return new ExportCard(row.name(), row.setCode(), row.collectorNumber(), row.quantity(), row.board(), image);
	}

	/**
	 * Scryfall keeps a double-faced card's back picture at the front's address with /front/ changed to /back/, for every
	 * printing (the same rule as frontend/src/lib/cardFace.ts). Null for single-faced cards and for any other address.
	 */
	static String back(String front, boolean hasBackFace) {
		if (!hasBackFace || front == null || !front.startsWith(SCRYFALL_IMAGES) || !front.contains("/front/")) {
			return null;
		}
		return front.replaceFirst("/front/", "/back/");
	}

	private static String blankToNull(String value) {
		return value == null || value.isBlank() ? null : value;
	}
}
