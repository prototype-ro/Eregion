package io.eregion.common;

import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import io.eregion.auth.CurrentUser;
import io.eregion.proxy.AssistantAccess;

/** Which optional parts of the app are turned on for the signed-in account, so the site shows only what works for them. */
@RestController
@RequestMapping("/api")
public class FeaturesController {

	public record Features(boolean assistant) {
	}

	private final AssistantAccess assistant;

	public FeaturesController(AssistantAccess assistant) {
		this.assistant = assistant;
	}

	@GetMapping("/features")
	public Features features(@AuthenticationPrincipal Jwt jwt) {
		return new Features(jwt != null && assistant.allows(CurrentUser.id(jwt)));
	}
}
