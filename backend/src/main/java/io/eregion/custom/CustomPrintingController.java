package io.eregion.custom;

import java.io.IOException;
import java.time.Duration;
import java.util.List;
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
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import io.eregion.auth.CurrentUser;
import io.eregion.card.CardRepository;
import io.eregion.common.ApiException;
import io.eregion.custom.CustomPrintingRepository.CustomPrinting;
import io.eregion.custom.CustomPrintingRepository.Image;
import io.eregion.ratelimit.RateLimits;

/** A player's own card art, such as proxies, that can be used in place of a Scryfall printing. */
@RestController
@RequestMapping("/api")
public class CustomPrintingController {

	static final int MAX_PER_USER = 300;

	private final CustomPrintingRepository repository;
	private final CardRepository cards;
	private final RateLimits limits;
	/** The checks, budgets and storage every uploaded image shares. */
	private final ArtUploads uploads;

	public CustomPrintingController(CustomPrintingRepository repository, CardRepository cards, RateLimits limits, ArtUploads uploads) {
		this.repository = repository;
		this.cards = cards;
		this.limits = limits;
		this.uploads = uploads;
	}

	/** All of the player's custom art, so a page can show which cards have some. */
	@GetMapping("/custom-printings")
	public List<CustomPrinting> all(@AuthenticationPrincipal Jwt jwt) {
		return repository.list(CurrentUser.id(jwt), null);
	}

	@GetMapping("/cards/{cardId}/custom-printings")
	public List<CustomPrinting> forCard(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID cardId) {
		return repository.list(CurrentUser.id(jwt), cardId);
	}

	@PostMapping("/cards/{cardId}/custom-printings")
	@ResponseStatus(HttpStatus.CREATED)
	public CustomPrinting upload(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID cardId,
			@RequestParam("file") MultipartFile file, @RequestParam(defaultValue = "") String label) throws IOException {
		UUID userId = CurrentUser.id(jwt);
		limits.upload(userId);
		cards.findById(cardId).orElseThrow(() -> ApiException.notFound("Card"));
		UUID id = uploads.store(userId, file, new ArtUploads.Quota(() -> repository.count(userId), MAX_PER_USER, "custom arts"),
				(image, inDatabase) -> repository.insert(userId, cardId, cleanLabel(label), image.contentType(), image.data(), inDatabase),
				repository::delete);
		return repository.findOwned(id, userId).orElseThrow();
	}

	@DeleteMapping("/custom-printings/{id}")
	@ResponseStatus(HttpStatus.NO_CONTENT)
	public void delete(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
		repository.findOwned(id, CurrentUser.id(jwt)).orElseThrow(() -> ApiException.notFound("Custom art"));
		repository.delete(id);
	}

	/**
	 * The image itself. Served as exactly the type we checked, with headers that stop a browser from
	 * guessing a different type or running anything in it.
	 */
	@GetMapping("/custom-printings/{id}/image")
	public ResponseEntity<byte[]> image(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
		Image image = repository.imageFor(id, CurrentUser.idOrNull(jwt)).orElseThrow(() -> ApiException.notFound("Custom art"));
		return ResponseEntity.ok()
				.contentType(MediaType.parseMediaType(image.contentType()))
				.cacheControl(CacheControl.maxAge(Duration.ofDays(1)).cachePrivate().immutable())
				.header("X-Content-Type-Options", "nosniff")
				.header("Content-Security-Policy", "default-src 'none'; sandbox")
				.body(uploads.read(image.id(), image.storedIn(), image.data()));
	}

	static String cleanLabel(String label) {
		return ArtUploads.cleanLabel(label, "Custom");
	}
}
