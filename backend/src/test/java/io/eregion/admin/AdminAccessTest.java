package io.eregion.admin;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.HashMap;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import org.junit.jupiter.api.Test;

import io.eregion.auth.User;
import io.eregion.auth.UserRepository;
import io.eregion.common.ApiException;

/**
 * An address on the admin list makes an admin only once its owner has proved it is theirs: anyone can sign up with a
 * listed address that has no account yet, and must get nothing for it.
 */
class AdminAccessTest {

	private static final String LISTED = "boss@example.com";

	/** Accounts held in memory, so no database is needed. */
	private static final class Accounts extends UserRepository {

		private final Map<UUID, User> byId = new HashMap<>();

		Accounts() {
			super(null);
		}

		UUID add(String email, boolean verified) {
			UUID id = UUID.randomUUID();
			byId.put(id, new User(id, email, "x", "Player", verified, 0));
			return id;
		}

		@Override
		public Optional<User> findById(UUID id) {
			return Optional.ofNullable(byId.get(id));
		}
	}

	@Test
	void aListedAddressThatWasNeverConfirmedIsNoAdmin() {
		Accounts accounts = new Accounts();
		UUID unconfirmed = accounts.add(LISTED, false);
		AdminAccess access = new AdminAccess(accounts, LISTED);

		assertThat(access.isAdmin(unconfirmed)).isFalse();
		assertThatThrownBy(() -> access.require(unconfirmed)).isInstanceOf(ApiException.class);
	}

	@Test
	void aListedAndConfirmedAddressIsAnAdminWhateverItsCase() {
		Accounts accounts = new Accounts();
		UUID confirmed = accounts.add("Boss@Example.com", true);
		AdminAccess access = new AdminAccess(accounts, " other@example.com , " + LISTED);

		assertThat(access.isAdmin(confirmed)).isTrue();
		access.require(confirmed);
	}

	@Test
	void nobodyElseIsAnAdmin() {
		Accounts accounts = new Accounts();
		UUID player = accounts.add("player@example.com", true);
		UUID listed = accounts.add(LISTED, true);

		assertThat(new AdminAccess(accounts, LISTED).isAdmin(player)).isFalse();
		assertThat(new AdminAccess(accounts, LISTED).isAdmin(UUID.randomUUID())).as("no such account").isFalse();
		assertThat(new AdminAccess(accounts, "").isAdmin(listed)).as("an empty list names nobody").isFalse();
	}
}
