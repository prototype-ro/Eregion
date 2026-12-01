package io.eregion.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.mail.MailSendException;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import jakarta.mail.MessagingException;

class MailServiceTest {

	/** A mail server stand-in: fails the first {@code failures} sends, optionally slowly, and records the rest. */
	static class FakeServer extends JavaMailSenderImpl {
		final List<SimpleMailMessage> sent = new CopyOnWriteArrayList<>();
		final AtomicInteger tries = new AtomicInteger();
		final int failures;
		final long slowMillis;

		FakeServer(int failures, long slowMillis) {
			this.failures = failures;
			this.slowMillis = slowMillis;
		}

		@Override
		public void send(SimpleMailMessage... messages) {
			try {
				Thread.sleep(slowMillis);
			}
			catch (InterruptedException ex) {
				Thread.currentThread().interrupt();
			}
			if (tries.incrementAndGet() <= failures) {
				throw new MailSendException("connection refused");
			}
			sent.addAll(List.of(messages));
		}
	}

	private MailService mail;

	private MailService mail(FakeServer server) {
		mail = new MailService(server, "Eregion <no-reply@example.com>", false, List.of(Duration.ZERO, Duration.ZERO), "smtp.example.com:2525");
		return mail;
	}

	@AfterEach
	void tearDown() throws InterruptedException {
		if (TransactionSynchronizationManager.isSynchronizationActive()) {
			TransactionSynchronizationManager.clearSynchronization();
		}
		if (mail != null) {
			mail.stop();
		}
	}

	@Test
	void anEmailGoesOutInTheBackground() throws InterruptedException {
		FakeServer server = new FakeServer(0, 0);
		mail(server).send("player@example.com", "Confirm your email", "the link");

		assertThat(mail.awaitIdle(Duration.ofSeconds(5))).isTrue();
		assertThat(server.sent).singleElement().satisfies(message -> {
			assertThat(message.getTo()).containsExactly("player@example.com");
			assertThat(message.getFrom()).isEqualTo("Eregion <no-reply@example.com>");
			assertThat(message.getSubject()).isEqualTo("Confirm your email");
			assertThat(message.getText()).isEqualTo("the link");
		});
	}

	@Test
	void theCallerNeverWaitsOnASlowMailServer() throws InterruptedException {
		FakeServer server = new FakeServer(0, 2_000);
		long start = System.nanoTime();
		mail(server).send("player@example.com", "Reset your password", "the link");

		assertThat(Duration.ofNanos(System.nanoTime() - start)).isLessThan(Duration.ofMillis(500));
		assertThat(mail.awaitIdle(Duration.ofSeconds(10))).isTrue();
		assertThat(server.sent).hasSize(1);
	}

	@Test
	void aFailedSendIsTriedAgain() throws InterruptedException {
		FakeServer server = new FakeServer(2, 0);
		mail(server).send("player@example.com", "Confirm your email", "the link");

		assertThat(mail.awaitIdle(Duration.ofSeconds(5))).isTrue();
		assertThat(server.tries).hasValue(3);
		assertThat(server.sent).hasSize(1);
	}

	@Test
	void afterTheLastTryTheEmailIsGivenUpWithoutTroublingTheCaller() throws InterruptedException {
		FakeServer server = new FakeServer(Integer.MAX_VALUE, 0);
		mail(server).send("player@example.com", "Confirm your email", "the link");

		assertThat(mail.awaitIdle(Duration.ofSeconds(5))).isTrue();
		assertThat(server.tries).as("one try and two retries").hasValue(3);
		assertThat(server.sent).isEmpty();
	}

	@Test
	void insideATransactionTheEmailWaitsForTheCommit() throws InterruptedException {
		FakeServer server = new FakeServer(0, 0);
		mail(server);
		TransactionSynchronizationManager.initSynchronization();

		mail.send("player@example.com", "Reset your password", "the link");
		Thread.sleep(200);
		assertThat(server.sent).as("nothing before the commit").isEmpty();

		TransactionSynchronizationManager.getSynchronizations().forEach(TransactionSynchronization::afterCommit);
		assertThat(mail.awaitIdle(Duration.ofSeconds(5))).isTrue();
		assertThat(server.sent).hasSize(1);
	}

	@Test
	void aRolledBackChangeSendsNothing() throws InterruptedException {
		FakeServer server = new FakeServer(0, 0);
		mail(server);
		TransactionSynchronizationManager.initSynchronization();

		mail.send("player@example.com", "Reset your password", "the link");
		TransactionSynchronizationManager.getSynchronizations()
				.forEach(sync -> sync.afterCompletion(TransactionSynchronization.STATUS_ROLLED_BACK));

		Thread.sleep(200);
		assertThat(mail.awaitIdle(Duration.ofSeconds(1))).isTrue();
		assertThat(server.sent).isEmpty();
	}

	@Test
	void withoutAMailServerTheEmailIsOnlyLogged() {
		new MailService(null, "Eregion <no-reply@localhost>", false, MailService.RETRY_DELAYS, ":25")
				.send("player@example.com", "Confirm your email", "the link");
	}

	@Test
	void productionRefusesToStartWithoutAMailServer() {
		assertThatThrownBy(() -> new MailService(null, "Eregion <no-reply@localhost>", true, MailService.RETRY_DELAYS, ":25"))
				.isInstanceOf(IllegalStateException.class).hasMessageContaining("SPRING_MAIL_HOST");
	}

	@Test
	void anUnreachableMailServerAtStartIsLoggedNotThrown() {
		JavaMailSenderImpl unreachable = new JavaMailSenderImpl() {
			@Override
			public void testConnection() throws MessagingException {
				throw new MessagingException("Couldn't connect to host, port: smtp.example.com, 587; timeout 10000");
			}
		};
		mail(new FakeServer(0, 0)).checkConnection(unreachable);
	}
}
