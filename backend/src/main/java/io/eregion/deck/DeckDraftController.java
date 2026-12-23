package io.eregion.deck;

import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import io.eregion.auth.CurrentUser;
import io.eregion.deck.DeckDtos.DeckDraft;
import io.eregion.deck.DeckDtos.DraftRequest;
import io.eregion.ratelimit.RateLimits;
import jakarta.validation.Valid;

/** The unsaved edits of a deck, which autosave writes while its owner works on it. */
@RestController
@RequestMapping("/api/decks/{deckId}/draft")
public class DeckDraftController {

	private final DeckDraftService drafts;
	private final RateLimits limits;

	public DeckDraftController(DeckDraftService drafts, RateLimits limits) {
		this.drafts = drafts;
		this.limits = limits;
	}

	/** The draft, or 204 when there is none, which is the usual case and not an error. */
	@GetMapping
	public ResponseEntity<DeckDraft> get(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID deckId) {
		return drafts.find(deckId, CurrentUser.id(jwt)).map(ResponseEntity::ok).orElseGet(() -> ResponseEntity.noContent().build());
	}

	@PutMapping
	@ResponseStatus(HttpStatus.NO_CONTENT)
	public void save(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID deckId, @Valid @RequestBody DraftRequest request) {
		limits.draft(CurrentUser.id(jwt));
		drafts.save(deckId, CurrentUser.id(jwt), request);
	}

	@DeleteMapping
	@ResponseStatus(HttpStatus.NO_CONTENT)
	public void clear(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID deckId) {
		drafts.clear(deckId, CurrentUser.id(jwt));
	}
}
