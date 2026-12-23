package io.eregion.deck;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

public final class DeckDtos {

	private DeckDtos() {
	}

	// ---- requests ----

	/**
	 * One entry in a draft. printingId pins a printing (null means the card's default). tags are free-form labels.
	 * copy tells apart entries of the same card on the same board, each with its own art; left out, it is 1.
	 */
	public record DeckCardInput(
			@NotNull UUID cardId,
			@Min(1) @Max(99) int quantity,
			@NotBlank String board,
			UUID printingId,
			@Size(max = 12) List<@NotBlank @Size(max = 30) String> tags,
			UUID customPrintingId,
			@Min(1) @Max(99) Integer copy) {

		public DeckCardInput {
			copy = copy == null ? 1 : copy;
		}

		/** The card's first entry. */
		public DeckCardInput(UUID cardId, int quantity, String board, UUID printingId, List<String> tags, UUID customPrintingId) {
			this(cardId, quantity, board, printingId, tags, customPrintingId, 1);
		}
	}

	public record CreateDeckRequest(
			@NotBlank @Size(max = 80) String name,
			@Size(max = 40) String format,
			@Size(max = 200) String note,
			@Size(max = 1000) List<@Valid DeckCardInput> cards) {
	}

	/**
	 * A draft to save. fromVersion is the version the draft started from (leave it out only for a
	 * deck's first save). branchName starts a new branch from that version instead of extending its line.
	 */
	public record SaveVersionRequest(
			@Size(max = 200) String note,
			@NotNull @Size(min = 1, max = 1000, message = "a version needs at least one card") List<@Valid DeckCardInput> cards,
			Integer fromVersion,
			@Size(max = 40) String branchName) {
	}

	// ---- a card inside one version ----

	/** A snapshot row joined with card data and how many copies the viewer owns. */
	public record DeckCardLine(
			UUID cardId,
			String name,
			String manaCost,
			double manaValue,
			String primaryType,
			String typeLine,
			String colors,
			String colorIdentity,
			String oracleText,
			String commanderLegality,
			String rarity,
			String artist,
			String imageSmall,
			String imageNormal,
			String imageArtCrop,
			UUID printingId,
			UUID customPrintingId,
			String setCode,
			String setName,
			String collectorNumber,
			Double priceUsd,
			String board,
			int quantity,
			int owned,
			List<String> tags,
			/** What the card does in a deck (Ramp, Removal, ...), or null when nothing is known about it. */
			String role,
			/** Where the role came from: scryfall (community tagged) or regex (a guess from the rules text). */
			String roleSource,
			/** The card's other roles. Informational: stats and groups only ever use the main one. */
			List<String> secondaryRoles,
			/** True when the card's second face is a picture of its own, so the site can turn it over. */
			boolean hasBackFace,
			/** True for a card on Wizards' Game Changers list. */
			boolean gameChanger,
			/** Which entry of this card on this board: 1, or 2 and up for further entries with art of their own. */
			int copy) {

		/** A line with no role, for code that does not know about roles. */
		public DeckCardLine(UUID cardId, String name, String manaCost, double manaValue, String primaryType, String typeLine,
				String colors, String colorIdentity, String oracleText, String commanderLegality, String rarity, String artist,
				String imageSmall, String imageNormal, String imageArtCrop, UUID printingId, UUID customPrintingId, String setCode,
				String setName, String collectorNumber, Double priceUsd, String board, int quantity, int owned, List<String> tags) {
			this(cardId, name, manaCost, manaValue, primaryType, typeLine, colors, colorIdentity, oracleText, commanderLegality, rarity,
					artist, imageSmall, imageNormal, imageArtCrop, printingId, customPrintingId, setCode, setName, collectorNumber, priceUsd,
					board, quantity, owned, tags, null, null, List.of(), false, false, 1);
		}

		/** The same line as another entry of the card. */
		public DeckCardLine withCopy(int number) {
			return new DeckCardLine(cardId, name, manaCost, manaValue, primaryType, typeLine, colors, colorIdentity, oracleText,
					commanderLegality, rarity, artist, imageSmall, imageNormal, imageArtCrop, printingId, customPrintingId, setCode, setName,
					collectorNumber, priceUsd, board, quantity, owned, tags, role, roleSource, secondaryRoles, hasBackFace, gameChanger, number);
		}

		/** The line in the form a draft is saved in. */
		public DeckCardInput toInput() {
			return new DeckCardInput(cardId, quantity, board, printingId, tags, customPrintingId, copy);
		}
	}

	public record DeckStats(
			int totalCards,
			double averageManaValue,
			List<Integer> curve,
			Map<String, Integer> types,
			int lands,
			int owned,
			int missing,
			double totalPriceUsd,
			/** Cards per role, without lands, in the order roles are shown. Cards with no known role are counted under "Uncategorized". */
			Map<String, Integer> roles) {
	}

	public record VersionDetail(
			int versionNumber,
			String note,
			Instant createdAt,
			List<DeckCardLine> cards,
			DeckStats stats,
			UUID branchId,
			String branchName,
			Integer parentVersion,
			boolean head) {
	}

	public record VersionSummary(
			int versionNumber,
			String note,
			Instant createdAt,
			int cardCount,
			double averageManaValue,
			UUID branchId,
			Integer parentVersion,
			Integer mergeParent,
			int added,
			int removed) {
	}

	/** One line of development. forkedFromVersion is where it split off. main is the line other branches merge into. */
	public record BranchDto(UUID id, String name, Integer forkedFromVersion, boolean main, List<VersionSummary> versions) {
	}

	public record Timeline(List<BranchDto> branches) {
	}

	// ---- decks ----

	public record DeckDetail(
			UUID id,
			String name,
			String format,
			Instant createdAt,
			Instant updatedAt,
			VersionDetail latest,
			String visibility,
			Integer publishedVersion,
			String description,
			/** Whether the public page shows the versions that led to the published one. */
			boolean publicHistory,
			/** The bracket the owner says the deck is, or null. */
			Integer declaredBracket) {
	}

	/** Makes a deck public, showing one chosen version, or private again. versionNumber is required for public. */
	public record RenameBranchRequest(@NotBlank @Size(max = 40) String name) {
	}

	/** showHistory, when given, sets whether a public deck shows the versions that led to its published one. */
	public record VisibilityRequest(@NotBlank String visibility, Integer versionNumber, Boolean showHistory) {
	}

	/**
	 * A deck as listed on the decks page. The numbers describe the latest version, the one the deck opens
	 * on. issues is what keeps that version from being a legal Commander deck, empty when it is.
	 */
	/** A deck in its owner's trash: when it was deleted and when it will be removed for good. */
	public record TrashedDeck(UUID id, String name, java.time.Instant deletedAt, java.time.Instant purgeAt) {
	}

	public record DeckSummary(
			UUID id,
			String name,
			String format,
			int latestVersion,
			String latestBranch,
			boolean latestOnMain,
			int versionCount,
			int branchCount,
			int cardCount,
			double priceUsd,
			String commanderName,
			List<String> artUrls,
			String colorIdentity,
			List<String> issues,
			Instant updatedAt,
			String visibility,
			Integer publishedVersion,
			boolean pinned,
			boolean archived,
			/** The latest version's bracket, once worked out (decks of 60 or more cards). */
			Integer bracket,
			String bracketName) {
	}

	/** Changes only the flags that are given. */
	public record DeckFlagsRequest(Boolean pinned, Boolean archived) {
	}

	public record DeckFlags(boolean pinned, boolean archived) {
	}

	/** Changes only what is given: the name, the description, or both. */
	/** declaredBracket sets the bracket the owner says the deck is; 0 clears it. Fields left out stay as they are. */
	public record UpdateDeckRequest(@Size(max = 80) String name, @Size(max = 2000) String description,
			@jakarta.validation.constraints.Min(0) @jakarta.validation.constraints.Max(5) Integer declaredBracket) {
	}

	// ---- diff ----

	public record CardChange(
			UUID cardId,
			String name,
			String manaCost,
			double manaValue,
			String primaryType,
			String board,
			int quantity,
			int copy) {
	}

	public record QuantityChange(UUID cardId, String name, String board, int from, int to, int copy) {
	}

	/** A card kept in the deck whose chosen printing changed. from and to read like "2XM 190". */
	public record PrintingChange(UUID cardId, String name, String board, String from, String to, int copy) {
	}

	/** A card kept in the deck whose tags changed. */
	public record TagChange(UUID cardId, String name, String board, List<String> added, List<String> removed, int copy) {
	}

	public record StatsChange(
			DeckStats from,
			DeckStats to,
			double averageManaValueDelta,
			List<Integer> curveDelta,
			Map<String, Integer> typeDelta,
			int totalDelta,
			int landsDelta,
			Map<String, Integer> roleDelta) {
	}

	public record DeckDiff(
			int fromVersion,
			int toVersion,
			List<CardChange> added,
			List<CardChange> removed,
			List<QuantityChange> changed,
			List<PrintingChange> printings,
			List<TagChange> tags,
			StatsChange stats) {
	}

	// ---- editing the timeline ----

	/** The cards of an existing version, replaced in place. A note is changed only when one is given. */
	public record ApplyChangesRequest(
			@Size(max = 200) String note,
			@NotNull @Size(min = 1, max = 1000, message = "a version needs at least one card") List<@Valid DeckCardInput> cards) {
	}

	// ---- unsaved edits ----

	/** The unsaved edits to keep. baseVersion is the version they started from, left out while the deck has none. */
	public record DraftRequest(@Min(1) Integer baseVersion, @NotNull @Size(max = 1000) List<@NotNull @Valid DeckCardInput> lines) {
	}

	public record DeckDraft(Integer baseVersion, List<DeckCardLine> lines, Instant updatedAt) {
	}

	public record NoteRequest(@Size(max = 200) String note) {
	}

	/** One side of a merge conflict. A null quantity means the card is not in that version. */
	public record MergeSide(Integer quantity, String printing, List<String> tags) {
	}

	public record MergeConflict(UUID cardId, String name, String board, MergeSide base, MergeSide ours, MergeSide theirs, int copy) {
		public String key() {
			return Merger.keyOf(cardId, board, copy);
		}
	}

	/**
	 * What merging a branch into main would do. changes lists what main would gain or lose, leaving out
	 * conflicts, which wait for a choice. baseVersion is the version both lines grew from.
	 */
	public record MergePreview(
			String sourceBranch,
			int sourceVersion,
			int mainVersion,
			Integer baseVersion,
			boolean upToDate,
			DeckDiff changes,
			List<MergeConflict> conflicts) {
	}

	/**
	 * Merges a branch into main. The expected versions are the heads that were previewed, so a merge
	 * never applies to lines that changed in the meantime. resolutions maps "cardId|board" (with "|copy" after it for a
	 * card's further entries) to "ours" or "theirs".
	 */
	public record MergeRequest(
			@NotNull UUID sourceBranchId,
			@NotNull Integer expectedMainVersion,
			@NotNull Integer expectedSourceVersion,
			Map<String, String> resolutions,
			@Size(max = 200) String note,
			Boolean deleteBranch,
			/** The branch that receives the merge. Left out, it is main. */
			UUID targetBranchId) {
	}

	// ---- card history and branch status ----

	/** One entry of a card in one version of a deck. printing reads like "2XM 190" or "Custom: label". */
	public record CardAppearance(int versionNumber, String board, int quantity, String printing, List<String> tags, int copy) {
	}

	/**
	 * How far a branch is from main. ahead counts versions on the branch that main does not have, behind
	 * counts versions on main that the branch does not have. baseVersion is the newest version they share.
	 */
	public record BranchStatus(UUID branchId, String name, int ahead, int behind, Integer baseVersion, int headVersion, int mainVersion) {
	}
}
