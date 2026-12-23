package io.eregion.play;

import static io.eregion.play.LobbyServiceTest.inTx;
import static io.eregion.play.LobbyServiceTest.user;
import static org.assertj.core.api.Assertions.assertThat;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.function.IntConsumer;

import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

import io.eregion.common.ApiException;
import io.eregion.play.PlayDtos.CreateLobbyRequest;
import io.eregion.support.PostgresTest;

/** The limit of ten tables per player holds when the player opens or joins several at once. */
class LobbyRaceTest extends PostgresTest {

	@BeforeAll
	static void wireAll() {
		LobbyServiceTest.wire();
	}

	/** A service whose count of the player's tables takes its time, so requests at the same moment all count before any adds. */
	private static LobbyService slowCounting() {
		LobbyRepository slow = new LobbyRepository(jdbc) {
			@Override
			public int activeCount(UUID userId) {
				int active = super.activeCount(userId);
				pause();
				return active;
			}
		};
		return new LobbyService(slow, new LookRepository(jdbc), PlayTickets.off(), new io.eregion.deck.DeckRepository(jdbc, new org.springframework.jdbc.core.JdbcTemplate(dataSource)));
	}

	static void pause() {
		try {
			Thread.sleep(300);
		}
		catch (InterruptedException ex) {
			Thread.currentThread().interrupt();
		}
	}

	/** Runs work(0..n-1) on n threads released together. Returns how many succeeded; the rest must be refused with 409. */
	static int together(int n, IntConsumer work) throws Exception {
		ExecutorService pool = Executors.newFixedThreadPool(n);
		CountDownLatch go = new CountDownLatch(1);
		List<Future<Boolean>> results = new ArrayList<>();
		for (int i = 0; i < n; i++) {
			int index = i;
			results.add(pool.submit(() -> {
				go.await();
				try {
					work.accept(index);
					return true;
				}
				catch (ApiException ex) {
					assertThat(ex.status()).isEqualTo(HttpStatus.CONFLICT);
					return false;
				}
			}));
		}
		go.countDown();
		int succeeded = 0;
		for (Future<Boolean> result : results) {
			succeeded += result.get() ? 1 : 0;
		}
		pool.shutdown();
		return succeeded;
	}

	private static void nineTables(UUID player) {
		for (int i = 0; i < 9; i++) {
			inTx(() -> LobbyServiceTest.service.create(player, new CreateLobbyRequest("Table", "freeform", 2)));
		}
	}

	@Test
	void openingSeveralAtOnceCannotPassTheLimit() throws Exception {
		UUID player = user("Busy");
		nineTables(player);
		LobbyService slow = slowCounting();

		int opened = together(4, i -> inTx(() -> slow.create(player, new CreateLobbyRequest("One more", "freeform", 2))));

		assertThat(opened).isEqualTo(1);
		assertThat(new LobbyRepository(jdbc).activeCount(player)).isEqualTo(LobbyRules.MAX_ACTIVE);
	}

	@Test
	void joiningSeveralAtOnceCannotPassTheLimit() throws Exception {
		UUID player = user("Busy");
		nineTables(player);
		List<String> codes = new ArrayList<>();
		for (int i = 0; i < 4; i++) {
			UUID host = user("Host " + i);
			codes.add(inTx(() -> LobbyServiceTest.service.create(host, new CreateLobbyRequest("Theirs", "freeform", 4))).code());
		}
		LobbyService slow = slowCounting();

		int joined = together(4, i -> inTx(() -> slow.join(codes.get(i), player)));

		assertThat(joined).isEqualTo(1);
		assertThat(new LobbyRepository(jdbc).activeCount(player)).isEqualTo(LobbyRules.MAX_ACTIVE);
	}
}
