package io.eregion.deck;

import java.util.Optional;
import java.util.UUID;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import io.eregion.deck.DeckDtos.DeckDraft;
import io.eregion.deck.DeckDtos.DraftRequest;

/** Keeps a deck's unsaved edits on the server. No version is ever created or changed here. */
@Service
public class DeckDraftService {

	private final DeckService service;
	private final DeckRepository decks;
	private final DeckDraftRepository drafts;

	public DeckDraftService(DeckService service, DeckRepository decks, DeckDraftRepository drafts) {
		this.service = service;
		this.decks = decks;
		this.drafts = drafts;
	}

	@Transactional(readOnly = true)
	public Optional<DeckDraft> find(UUID deckId, UUID userId) {
		service.owned(deckId, userId);
		return drafts.find(deckId, userId).map(row -> new DeckDraft(row.baseVersion(), decks.draftLines(deckId, userId), row.updatedAt()));
	}

	/** Replaces the draft. The cards pass the same checks as a version's, except that there may be none. */
	@Transactional
	public void save(UUID deckId, UUID userId, DraftRequest request) {
		service.owned(deckId, userId);
		if (request.baseVersion() != null) {
			service.requireVersion(deckId, request.baseVersion());
		}
		drafts.save(deckId, userId, request.baseVersion(), service.prepare(userId, request.lines()));
	}

	@Transactional
	public void clear(UUID deckId, UUID userId) {
		service.owned(deckId, userId);
		drafts.clear(deckId, userId);
	}
}
