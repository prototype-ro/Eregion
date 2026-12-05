package io.eregion.proxy;

import java.util.List;
import java.util.UUID;

import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import io.eregion.auth.CurrentUser;
import io.eregion.proxy.ProxyDtos.ArtMemory;
import io.eregion.proxy.ProxyDtos.ChatReply;
import io.eregion.proxy.ProxyDtos.ChatRequest;
import io.eregion.proxy.ProxyDtos.ConfirmRequest;
import io.eregion.proxy.ProxyDtos.EditRequest;
import io.eregion.proxy.ProxyDtos.CurrentRequest;
import io.eregion.proxy.ProxyDtos.GenerateRequest;
import io.eregion.proxy.ProxyDtos.Generation;
import io.eregion.proxy.ProxyDtos.LessonRequest;
import io.eregion.proxy.ProxyDtos.LibraryRequest;
import io.eregion.proxy.ProxyDtos.Lore;
import io.eregion.proxy.ProxyDtos.LoreRequest;
import io.eregion.proxy.ProxyDtos.MjParamsRequest;
import io.eregion.proxy.ProxyDtos.PitchRequest;
import io.eregion.proxy.ProxyDtos.Pitches;
import io.eregion.proxy.ProxyDtos.RenderReply;
import io.eregion.proxy.ProxyDtos.RenderRequest;
import io.eregion.proxy.ProxyDtos.RewriteRequest;
import io.eregion.proxy.ProxyDtos.RulesRequest;
import io.eregion.proxy.ProxyDtos.Treatment;
import jakarta.validation.Valid;

/** Proxy art prompts for the cards of one of the player's decks. */
@RestController
@RequestMapping("/api/decks/{deckId}")
public class ProxyController {

	private final ProxyService service;
	private final PaidModelGate gate;

	public ProxyController(ProxyService service, PaidModelGate gate) {
		this.service = service;
		this.gate = gate;
	}

	@GetMapping("/lore")
	public Lore lore(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID deckId) {
		return service.lore(CurrentUser.id(jwt), deckId);
	}

	@PutMapping("/lore")
	public Lore saveLore(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID deckId, @Valid @RequestBody LoreRequest request) {
		return service.saveLore(CurrentUser.id(jwt), deckId, request.lore(), request.mjParams());
	}

	@PutMapping("/mj-params")
	public Lore saveMjParams(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID deckId, @Valid @RequestBody MjParamsRequest request) {
		return service.saveMjParams(CurrentUser.id(jwt), deckId, request.mjParams());
	}

	@GetMapping("/proxies")
	public List<Treatment> proxies(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID deckId) {
		return service.treatments(CurrentUser.id(jwt), deckId);
	}

	@PostMapping("/proxies/{cardId}/generate")
	public Treatment generate(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID deckId, @PathVariable UUID cardId, @RequestParam(defaultValue = "1") int copy,
			@Valid @RequestBody GenerateRequest request) {
		UUID userId = CurrentUser.id(jwt);
		gate.proxy(userId);
		return service.generate(userId, deckId, cardId, copy(copy), request.mode(), request.instruction(), request.ignoreType(), request.ignoreRulesText(),
				request.loreOnly(), request.tier(), request.ignoreLore(), request.direction(), request.reason());
	}

	/** Three pitches to pick from before a prompt is written. A model call, nothing saved. */
	@PostMapping("/proxies/{cardId}/pitches")
	public Pitches pitches(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID deckId, @PathVariable UUID cardId, @RequestParam(defaultValue = "1") int copy, @Valid @RequestBody PitchRequest request) {
		UUID userId = CurrentUser.id(jwt);
		gate.proxy(userId);
		return service.pitches(userId, deckId, cardId, copy(copy), request.mode(), request.ignoreType(), request.ignoreRulesText(), request.loreOnly(),
				request.ignoreLore(), request.tier(), request.direction());
	}

	/** The player's own edit of the prompt's parts. No model call. */
	@PutMapping("/proxies/{cardId}/parts")
	public Treatment editParts(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID deckId, @PathVariable UUID cardId, @RequestParam(defaultValue = "1") int copy, @Valid @RequestBody EditRequest request) {
		return service.editParts(CurrentUser.id(jwt), deckId, cardId, copy(copy), request.parts());
	}

	@PostMapping("/proxies/{cardId}/rewrite")
	public Treatment rewrite(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID deckId, @PathVariable UUID cardId, @RequestParam(defaultValue = "1") int copy, @Valid @RequestBody RewriteRequest request) {
		UUID userId = CurrentUser.id(jwt);
		gate.proxy(userId);
		return service.rewritePart(userId, deckId, cardId, copy(copy), request.part(), request.instruction());
	}

	/** The player's render, judged against the current prompt; answers with the fixed prompt and what went wrong. */
	@PostMapping("/proxies/{cardId}/render")
	public RenderReply render(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID deckId, @PathVariable UUID cardId, @RequestParam(defaultValue = "1") int copy, @Valid @RequestBody RenderRequest request) {
		UUID userId = CurrentUser.id(jwt);
		gate.proxy(userId);
		return service.render(userId, deckId, cardId, copy(copy), request.mediaType(), request.data());
	}

	@PostMapping("/art-memory/characters")
	public ArtMemory saveCharacter(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID deckId, @Valid @RequestBody LibraryRequest request) {
		return service.saveCharacter(CurrentUser.id(jwt), deckId, request.name(), request.race(), request.design());
	}

	@DeleteMapping("/art-memory/characters/{characterId}")
	public ArtMemory deleteCharacter(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID deckId, @PathVariable UUID characterId) {
		return service.deleteCharacter(CurrentUser.id(jwt), deckId, characterId);
	}

	@PostMapping("/proxies/{cardId}/chat")
	public ChatReply chat(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID deckId, @PathVariable UUID cardId, @RequestParam(defaultValue = "1") int copy, @Valid @RequestBody ChatRequest request) {
		UUID userId = CurrentUser.id(jwt);
		gate.proxy(userId);
		return service.chat(userId, deckId, cardId, copy(copy), request.mode(), request.ignoreType(), request.ignoreRulesText(), request.loreOnly(), request.messages(), request.ignoreLore());
	}

	@GetMapping("/proxies/{cardId}/history")
	public List<Generation> history(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID deckId, @PathVariable UUID cardId, @RequestParam(defaultValue = "1") int copy) {
		return service.history(CurrentUser.id(jwt), deckId, cardId, copy(copy));
	}

	@PutMapping("/proxies/{cardId}/confirmed")
	public Treatment confirm(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID deckId, @PathVariable UUID cardId, @RequestParam(defaultValue = "1") int copy,
			@RequestBody ConfirmRequest request) {
		return service.confirm(CurrentUser.id(jwt), deckId, cardId, copy(copy), request.confirmed());
	}

	/** The deck's art memory: standing rules and lessons from earlier renders. */
	@GetMapping("/art-memory")
	public ArtMemory artMemory(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID deckId) {
		return service.artMemory(CurrentUser.id(jwt), deckId);
	}

	@PutMapping("/art-memory/rules")
	public ArtMemory saveArtRules(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID deckId, @Valid @RequestBody RulesRequest request) {
		return service.saveArtRules(CurrentUser.id(jwt), deckId, request.rules());
	}

	@PostMapping("/art-memory/lessons")
	public ArtMemory addLesson(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID deckId, @Valid @RequestBody LessonRequest request) {
		return service.addLesson(CurrentUser.id(jwt), deckId, request.lesson());
	}

	@DeleteMapping("/art-memory/lessons/{lessonId}")
	public ArtMemory deleteLesson(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID deckId, @PathVariable UUID lessonId) {
		return service.deleteLesson(CurrentUser.id(jwt), deckId, lessonId);
	}

	/** Which of the card's entries the thread is for, checked: 1 to 99. */
	private static int copy(int copy) {
		if (copy < 1 || copy > ProxyService.MAX_COPY) {
			throw io.eregion.common.ApiException.badRequest("copy must be between 1 and " + ProxyService.MAX_COPY);
		}
		return copy;
	}

	@PutMapping("/proxies/{cardId}/current")
	public Treatment setCurrent(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID deckId, @PathVariable UUID cardId, @RequestParam(defaultValue = "1") int copy,
			@Valid @RequestBody CurrentRequest request) {
		return service.setCurrent(CurrentUser.id(jwt), deckId, cardId, copy(copy), request.generationId());
	}
}
