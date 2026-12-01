package io.eregion.auth;

import java.time.Duration;
import java.util.List;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import jakarta.annotation.PreDestroy;

/**
 * Sends the app's emails. With a mail server configured (spring.mail.host) they go out by SMTP, in the background: a
 * request that triggers an email (sign-up, a password reset) answers at once, never waits on the mail server and never
 * holds a database connection while it does. Inside a transaction the email waits for the commit, so a change that is
 * rolled back sends nothing. A failed send is tried again twice before it is given up and logged.
 *
 * Without a mail server, as in local development, each message is written to the log with its link so it can be
 * followed by hand.
 */
@Service
public class MailService implements Mailer {

	private static final Logger log = LoggerFactory.getLogger(MailService.class);

	/** How long to wait before each new try of a failed send. The first try is immediate. */
	static final List<Duration> RETRY_DELAYS = List.of(Duration.ofSeconds(20), Duration.ofMinutes(2));

	/** Emails waiting or being retried at once. Past this, new ones are logged and dropped instead of piling up in memory. */
	static final int MAX_PENDING = 500;

	private final JavaMailSender sender;
	private final String from;
	private final boolean production;
	private final List<Duration> retryDelays;
	private final String server;
	private final ScheduledExecutorService worker;
	private final AtomicInteger pending = new AtomicInteger();

	@Autowired
	public MailService(ObjectProvider<JavaMailSender> smtp, @Value("${eregion.mail.from:Eregion <no-reply@localhost>}") String from,
			@Value("${eregion.env:dev}") String environment, @Value("${spring.mail.host:}") String host,
			@Value("${spring.mail.port:25}") int port) {
		// Spring Boot builds a sender for any spring.mail.host, even an empty one passed through by docker compose.
		this(host.isBlank() ? null : smtp.getIfAvailable(), from, "production".equalsIgnoreCase(environment), RETRY_DELAYS, host + ":" + port);
	}

	MailService(JavaMailSender sender, String from, boolean production, List<Duration> retryDelays, String server) {
		// Without mail, nobody can confirm an address (needed to publish a deck) or reset a password, and the
		// one-use links would only exist in the log. Production refuses to start rather than fail quietly.
		if (production && sender == null) {
			throw new IllegalStateException("No mail server is configured. Set SPRING_MAIL_HOST, SPRING_MAIL_PORT, SPRING_MAIL_USERNAME and SPRING_MAIL_PASSWORD before running in production.");
		}
		this.sender = sender;
		this.from = from;
		this.production = production;
		this.retryDelays = List.copyOf(retryDelays);
		this.server = server;
		this.worker = sender == null ? null : Executors.newSingleThreadScheduledExecutor(Thread.ofPlatform().name("mail").daemon().factory());
	}

	@Override
	public void send(String to, String subject, String body) {
		if (sender == null) {
			log.info("MAIL (no mail server configured, not sent)\n  to: {}\n  subject: {}\n{}", to, subject, body);
			return;
		}
		SimpleMailMessage message = new SimpleMailMessage();
		message.setFrom(from);
		message.setTo(to);
		message.setSubject(subject);
		message.setText(body);
		if (TransactionSynchronizationManager.isSynchronizationActive()) {
			TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
				@Override
				public void afterCommit() {
					enqueue(message);
				}
			});
		}
		else {
			enqueue(message);
		}
	}

	private void enqueue(SimpleMailMessage message) {
		if (pending.incrementAndGet() > MAX_PENDING) {
			pending.decrementAndGet();
			log.error("Too many emails waiting; not sending ({})", message.getSubject());
			return;
		}
		try {
			worker.execute(() -> attempt(message, 0));
		}
		catch (RejectedExecutionException ex) {
			pending.decrementAndGet();
			log.error("Shutting down; not sending ({})", message.getSubject());
		}
	}

	private void attempt(SimpleMailMessage message, int retries) {
		try {
			sender.send(message);
			pending.decrementAndGet();
		}
		catch (RuntimeException ex) {
			if (retries < retryDelays.size()) {
				Duration wait = retryDelays.get(retries);
				log.warn("Could not send mail ({}), trying again in {} s: {}", message.getSubject(), wait.toSeconds(), ex.getMessage());
				try {
					worker.schedule(() -> attempt(message, retries + 1), wait.toMillis(), TimeUnit.MILLISECONDS);
					return;
				}
				catch (RejectedExecutionException shuttingDown) {
					// Falls through to giving up.
				}
			}
			pending.decrementAndGet();
			// The address is personal data, so production logs only what was being sent.
			log.error("Could not send mail ({}) to {} after {} tries: {}", message.getSubject(),
					production ? "a user" : String.join(", ", message.getTo()), retries + 1, ex.getMessage());
		}
	}

	/**
	 * Once the app is up, connects to the mail server and signs in, in the background, so a server that cannot be
	 * reached (a host that blocks the port) or a wrong login shows in the log at once, not only when someone signs up.
	 */
	@EventListener(ApplicationReadyEvent.class)
	public void checkServer() {
		if (sender instanceof JavaMailSenderImpl smtp) {
			try {
				worker.execute(() -> checkConnection(smtp));
			}
			catch (RejectedExecutionException ex) {
				// Shutting down already.
			}
		}
	}

	void checkConnection(JavaMailSenderImpl smtp) {
		try {
			smtp.testConnection();
			log.info("Mail server {} is reachable and accepts the login", server);
		}
		catch (Exception ex) {
			log.error("Cannot use the mail server {}: {}. Sign-up and password reset emails will not arrive. Check SPRING_MAIL_USERNAME "
					+ "and SPRING_MAIL_PASSWORD; if the server cannot be reached, the host may block the port (Render's free plan blocks "
					+ "25, 465 and 587), and most mail providers also listen on 2525.", server, ex.getMessage());
		}
	}

	/** True once nothing is waiting to be sent or retried, or false if that takes longer than the time given. */
	boolean awaitIdle(Duration timeout) throws InterruptedException {
		long end = System.nanoTime() + timeout.toNanos();
		while (pending.get() > 0) {
			if (System.nanoTime() > end) {
				return false;
			}
			Thread.sleep(10);
		}
		return true;
	}

	@PreDestroy
	void stop() throws InterruptedException {
		if (worker == null) {
			return;
		}
		// Emails already sending get a few seconds to finish; retries planned for later are given up.
		worker.shutdown();
		if (!worker.awaitTermination(10, TimeUnit.SECONDS)) {
			worker.shutdownNow();
		}
		if (pending.get() > 0) {
			log.warn("Stopped with {} email(s) not sent", pending.get());
		}
	}
}
