package io.eregion.proxy;

import java.util.Arrays;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import io.eregion.auth.User;
import io.eregion.auth.UserRepository;

/**
 * Who may use the writing assistant (proxy art prompts and the lore assistant). It runs Claude Code on the server owner's own
 * Claude subscription, so it is off unless the operator turns it on. Then any account with a confirmed email may use it, or,
 * when {@code EREGION_ASSISTANT_USERS} lists login emails (comma-separated), only those accounts.
 */
@Component
public class AssistantAccess {

	/** Why an account may not use the assistant. */
	public enum Refusal {
		/** The assistant is off on this server. */
		OFF,
		/** On, but limited to listed accounts and this account is not one of them. */
		NOT_ALLOWED,
		/** Allowed, but the email address is not confirmed yet. */
		UNVERIFIED
	}

	private final UserRepository users;
	private final boolean enabled;
	private final Set<String> emails;

	public AssistantAccess(UserRepository users, @Value("${eregion.assistant.enabled:false}") boolean enabled,
			@Value("${eregion.assistant.users:}") String emails) {
		this.users = users;
		this.enabled = enabled;
		this.emails = Arrays.stream(emails.split(","))
				.map(email -> email.strip().toLowerCase(Locale.ROOT))
				.filter(email -> !email.isEmpty())
				.collect(Collectors.toUnmodifiableSet());
	}

	/** Null when the account may use the assistant, otherwise why not. */
	public Refusal refusal(UUID userId) {
		if (!enabled) {
			return Refusal.OFF;
		}
		User user = users.findById(userId).orElse(null);
		if (user == null) {
			return Refusal.NOT_ALLOWED;
		}
		if (!emails.isEmpty() && (user.email() == null || !emails.contains(user.email().strip().toLowerCase(Locale.ROOT)))) {
			return Refusal.NOT_ALLOWED;
		}
		return user.emailVerified() ? null : Refusal.UNVERIFIED;
	}

	public boolean allows(UUID userId) {
		return refusal(userId) == null;
	}
}
