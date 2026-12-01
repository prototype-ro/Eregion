package io.eregion.proxy;

import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

import io.eregion.common.ApiException;
import io.eregion.ratelimit.RateLimits;

/**
 * Every call to the model runs on the server owner's own Claude subscription. So nothing runs until the operator turns
 * the assistant on, only the allowed accounts with a confirmed email may use it, and each stays inside its per-minute limit.
 */
@Component
public class PaidModelGate {

	private final AssistantAccess access;
	private final RateLimits limits;

	public PaidModelGate(AssistantAccess access, RateLimits limits) {
		this.access = access;
		this.limits = limits;
	}

	/** Before an art prompt generation or chat turn. */
	public void proxy(UUID userId) {
		requireAllowed(userId);
		limits.proxy(userId);
	}

	/** Before a lore draft, refine, check or turn. */
	public void lore(UUID userId) {
		requireAllowed(userId);
		limits.lore(userId);
	}

	private void requireAllowed(UUID userId) {
		var refusal = access.refusal(userId);
		if (refusal == AssistantAccess.Refusal.OFF) {
			throw new ApiException(HttpStatus.NOT_FOUND, "The writing assistant is not turned on for this server.");
		}
		if (refusal == AssistantAccess.Refusal.NOT_ALLOWED) {
			throw new ApiException(HttpStatus.NOT_FOUND, "The writing assistant is not turned on for this account.");
		}
		if (refusal == AssistantAccess.Refusal.UNVERIFIED) {
			throw ApiException.forbidden("Confirm your email to use the writing assistant.");
		}
	}
}
