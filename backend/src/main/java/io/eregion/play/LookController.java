package io.eregion.play;

import java.io.IOException;
import java.time.Duration;
import java.util.Map;
import java.util.UUID;

import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import io.eregion.auth.CurrentUser;
import io.eregion.play.LookRepository.LookImage;
import io.eregion.play.PlayDtos.Look;
import io.eregion.play.PlayDtos.LookChoice;
import io.eregion.play.PlayDtos.Looks;
import io.eregion.ratelimit.RateLimits;

/** How a player's side of the play table looks: their sleeves and playmats, a deck's choice, and their defaults. */
@RestController
public class LookController {

	private final LookService service;
	private final RateLimits limits;

	public LookController(LookService service, RateLimits limits) {
		this.service = service;
		this.limits = limits;
	}

	/** The player's images and their defaults. */
	@GetMapping("/api/play/looks")
	public Looks list(@AuthenticationPrincipal Jwt jwt) {
		return service.list(CurrentUser.id(jwt));
	}

	/** A new sleeve or playmat: the same file rules, budgets and storage as custom card art. */
	@PostMapping("/api/play/looks")
	@ResponseStatus(HttpStatus.CREATED)
	public Look upload(@AuthenticationPrincipal Jwt jwt, @RequestParam(defaultValue = "") String kind, @RequestParam(defaultValue = "") String label,
			@RequestParam(name = "file", required = false) MultipartFile file) throws IOException {
		UUID userId = CurrentUser.id(jwt);
		limits.upload(userId);
		return service.upload(userId, kind, label, file);
	}

	/** Decks and defaults that used it fall back. */
	@DeleteMapping("/api/play/looks/{id}")
	@ResponseStatus(HttpStatus.NO_CONTENT)
	public void delete(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
		UUID userId = CurrentUser.id(jwt);
		limits.play(userId);
		service.delete(userId, id);
	}

	/** Body { sleeveId?, playmatId? }: a field left out stays, null clears it. */
	@PutMapping("/api/play/looks/defaults")
	public LookChoice setDefaults(@AuthenticationPrincipal Jwt jwt, @RequestBody Map<String, Object> body) {
		UUID userId = CurrentUser.id(jwt);
		limits.play(userId);
		return service.setDefaults(userId, body);
	}

	/** What one of the player's decks chose. */
	@GetMapping("/api/decks/{deckId}/look")
	public LookChoice deckLook(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID deckId) {
		return service.deckLook(CurrentUser.id(jwt), deckId);
	}

	/** Body { sleeveId?, playmatId? }: a field left out stays, null clears it. Not a deck edit: no new version. */
	@PutMapping("/api/decks/{deckId}/look")
	public LookChoice setDeckLook(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID deckId, @RequestBody Map<String, Object> body) {
		UUID userId = CurrentUser.id(jwt);
		limits.play(userId);
		return service.setDeckLook(userId, deckId, body);
	}

	/**
	 * The image: for its owner, and for the players seated with them while it is what their seat shows. Served as exactly
	 * the type we checked, with headers that stop a browser from guessing a different type or running anything in it.
	 */
	@GetMapping("/api/play/looks/{id}/image")
	public ResponseEntity<byte[]> image(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
		LookImage image = service.image(id, CurrentUser.id(jwt));
		return ResponseEntity.ok()
				.contentType(MediaType.parseMediaType(image.contentType()))
				.cacheControl(CacheControl.maxAge(Duration.ofDays(1)).cachePrivate().immutable())
				.header("X-Content-Type-Options", "nosniff")
				.header("Content-Security-Policy", "default-src 'none'; sandbox")
				.body(service.bytes(image));
	}
}
