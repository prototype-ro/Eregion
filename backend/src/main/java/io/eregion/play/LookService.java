package io.eregion.play;

import java.io.IOException;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import io.eregion.common.ApiException;
import io.eregion.custom.ArtUploads;
import io.eregion.deck.DeckRepository;
import io.eregion.play.LookRepository.LookImage;
import io.eregion.play.LookRepository.LookRow;
import io.eregion.play.LookRepository.Pair;
import io.eregion.play.PlayDtos.Look;
import io.eregion.play.PlayDtos.LookChoice;
import io.eregion.play.PlayDtos.Looks;

/**
 * Sleeves and playmats. Each player keeps their own images of the two kinds; a deck may choose one of each, the player
 * may set a default of each, and a seat at the table shows the deck's choice, else the default, else none. Uploads
 * follow the same rules, budgets and storage as custom card art.
 */
@Service
public class LookService {

	static final String SLEEVE = "sleeve";
	static final String PLAYMAT = "playmat";
	static final Set<String> KINDS = Set.of(SLEEVE, PLAYMAT);
	/** Sleeves and playmats together. Admins are not held to it, as with custom art. */
	static final int MAX_PER_USER = 40;
	static final String SLEEVE_FIELD = "sleeveId";
	static final String PLAYMAT_FIELD = "playmatId";

	private final LookRepository looks;
	private final DeckRepository decks;
	private final ArtUploads uploads;

	public LookService(LookRepository looks, DeckRepository decks, ArtUploads uploads) {
		this.looks = looks;
		this.decks = decks;
		this.uploads = uploads;
	}

	@Transactional(readOnly = true)
	public Looks list(UUID userId) {
		Pair defaults = looks.defaults(userId);
		return new Looks(looks.list(userId).stream().map(LookService::look).toList(), defaults.sleeveId(), defaults.playmatId());
	}

	/** Not in a transaction: the bytes may go to the bucket, and a failure there removes the row again. */
	public Look upload(UUID userId, String kind, String label, MultipartFile file) throws IOException {
		String checkedKind = kind(kind);
		UUID id = uploads.store(userId, file, new ArtUploads.Quota(() -> looks.count(userId), MAX_PER_USER, "sleeves and playmats"),
				(image, inDatabase) -> looks.insert(userId, checkedKind, ArtUploads.cleanLabel(label, SLEEVE.equals(checkedKind) ? "Sleeve" : "Playmat"),
						image.contentType(), image.data(), image.width(), image.height(), inDatabase),
				looks::delete);
		return look(looks.findOwned(id, userId).orElseThrow());
	}

	/** Decks and defaults that chose it fall back; tables where it showed show the fallback on their next poll. */
	@Transactional
	public void delete(UUID userId, UUID id) {
		looks.findOwned(id, userId).orElseThrow(() -> ApiException.notFound("Sleeve or playmat"));
		looks.delete(id);
		looks.touchLobbiesOf(userId);
	}

	@Transactional
	public LookChoice setDefaults(UUID userId, Map<String, Object> body) {
		Pair chosen = choose(userId, looks.defaults(userId), body);
		looks.setDefaults(userId, chosen);
		looks.touchLobbiesOf(userId);
		return choice(chosen);
	}

	@Transactional(readOnly = true)
	public LookChoice deckLook(UUID userId, UUID deckId) {
		ownDeck(userId, deckId);
		return choice(looks.deckLook(deckId));
	}

	@Transactional
	public LookChoice setDeckLook(UUID userId, UUID deckId, Map<String, Object> body) {
		ownDeck(userId, deckId);
		Pair chosen = choose(userId, looks.deckLook(deckId), body);
		looks.setDeckLook(deckId, chosen);
		looks.touchLobbiesOf(userId);
		return choice(chosen);
	}

	@Transactional(readOnly = true)
	public LookImage image(UUID id, UUID viewerId) {
		return looks.imageFor(id, viewerId).orElseThrow(() -> ApiException.notFound("Sleeve or playmat"));
	}

	public byte[] bytes(LookImage image) {
		return uploads.read(image.id(), image.storedIn(), image.data());
	}

	// ---- internals ----

	private void ownDeck(UUID userId, UUID deckId) {
		decks.findOwned(deckId, userId).orElseThrow(() -> ApiException.notFound("Deck"));
	}

	/** The new choice: the current one with the fields the body names, each of which must be the player's image of that kind. */
	private Pair choose(UUID userId, Pair current, Map<String, Object> body) {
		Pair chosen = apply(current, body);
		check(userId, SLEEVE, chosen.sleeveId(), current.sleeveId());
		check(userId, PLAYMAT, chosen.playmatId(), current.playmatId());
		return chosen;
	}

	private void check(UUID userId, String kind, UUID id, UUID current) {
		if (id == null || id.equals(current)) {
			return;
		}
		LookRow found = looks.findOwned(id, userId).orElseThrow(() -> ApiException.notFound(SLEEVE.equals(kind) ? "Sleeve" : "Playmat"));
		checkKind(kind, found.kind());
	}

	static void checkKind(String wanted, String actual) {
		if (!wanted.equals(actual)) {
			throw ApiException.badRequest("That image is a " + actual + ", not a " + wanted);
		}
	}

	static String kind(String kind) {
		String trimmed = kind == null ? "" : kind.trim();
		if (!KINDS.contains(trimmed)) {
			throw ApiException.badRequest("kind must be sleeve or playmat");
		}
		return trimmed;
	}

	/**
	 * A field left out keeps its value; null clears it; an id sets it. Anything else in the body is refused, so a
	 * misspelt field cannot look like it worked.
	 */
	static Pair apply(Pair current, Map<String, Object> body) {
		if (body == null) {
			throw ApiException.badRequest("Send sleeveId and/or playmatId");
		}
		for (String field : body.keySet()) {
			if (!SLEEVE_FIELD.equals(field) && !PLAYMAT_FIELD.equals(field)) {
				throw ApiException.badRequest("Unknown field " + field + ". Send sleeveId and/or playmatId");
			}
		}
		UUID sleeve = body.containsKey(SLEEVE_FIELD) ? id(SLEEVE_FIELD, body.get(SLEEVE_FIELD)) : current.sleeveId();
		UUID playmat = body.containsKey(PLAYMAT_FIELD) ? id(PLAYMAT_FIELD, body.get(PLAYMAT_FIELD)) : current.playmatId();
		return new Pair(sleeve, playmat);
	}

	private static UUID id(String field, Object value) {
		if (value == null) {
			return null;
		}
		if (value instanceof String text) {
			try {
				return UUID.fromString(text.trim());
			}
			catch (IllegalArgumentException ex) {
				// fall through to the message below
			}
		}
		throw ApiException.badRequest(field + " must be the id of one of your images, or null for none");
	}

	static Look look(LookRow row) {
		return new Look(row.id(), row.kind(), row.label(), DeckExports.lookUrl(row.id()), row.width(), row.height(), row.createdAt());
	}

	private static LookChoice choice(Pair pair) {
		return new LookChoice(pair.sleeveId(), pair.playmatId());
	}
}
