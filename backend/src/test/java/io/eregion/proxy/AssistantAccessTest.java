package io.eregion.proxy;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import org.junit.jupiter.api.Test;

import io.eregion.auth.User;
import io.eregion.auth.UserRepository;

class AssistantAccessTest {

	static final UUID OWNER = UUID.randomUUID();
	static final UUID FRIEND = UUID.randomUUID();
	static final UUID UNVERIFIED = UUID.randomUUID();

	static class Users extends UserRepository {

		final Map<UUID, User> users = Map.of(
				OWNER, new User(OWNER, "Owner@Example.com", "x", "Owner", true, 0),
				FRIEND, new User(FRIEND, "friend@example.com", "x", "Friend", true, 0),
				UNVERIFIED, new User(UNVERIFIED, "late@example.com", "x", "Late", false, 0));

		Users() {
			super(null);
		}

		@Override
		public Optional<User> findById(UUID id) {
			return Optional.ofNullable(users.get(id));
		}
	}

	@Test
	void onlyTheListedAccountsMayUseIt() {
		var access = new AssistantAccess(new Users(), true, " owner@example.com , late@example.com");

		assertThat(access.allows(OWNER)).isTrue();
		assertThat(access.refusal(FRIEND)).isEqualTo(AssistantAccess.Refusal.NOT_ALLOWED);
		assertThat(access.refusal(UNVERIFIED)).isEqualTo(AssistantAccess.Refusal.UNVERIFIED);
		assertThat(access.refusal(UUID.randomUUID())).isEqualTo(AssistantAccess.Refusal.NOT_ALLOWED);
	}

	@Test
	void withoutAListEveryConfirmedAccountMayUseIt() {
		var access = new AssistantAccess(new Users(), true, "");

		assertThat(access.allows(OWNER)).isTrue();
		assertThat(access.allows(FRIEND)).isTrue();
		assertThat(access.refusal(UNVERIFIED)).isEqualTo(AssistantAccess.Refusal.UNVERIFIED);
		assertThat(access.refusal(UUID.randomUUID())).isEqualTo(AssistantAccess.Refusal.NOT_ALLOWED);
	}

	@Test
	void offMeansOffForEveryone() {
		assertThat(new AssistantAccess(new Users(), false, "owner@example.com").refusal(OWNER)).isEqualTo(AssistantAccess.Refusal.OFF);
	}
}
