package io.eregion.play;

import java.time.Duration;
import java.time.Instant;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import io.eregion.common.AdvisoryLock;

/**
 * Closes lobbies nothing has changed in for a while (12 hours by default), open or playing: an abandoned lobby would
 * otherwise keep its seats taken and its players' custom art shared with each other for good.
 */
@Service
public class LobbyCloser {

	private static final long LOCK_KEY = 0x45726567_0AL;
	private static final Logger log = LoggerFactory.getLogger(LobbyCloser.class);

	private final LobbyRepository lobbies;
	private final AdvisoryLock lock;
	private final Duration idleFor;

	public LobbyCloser(LobbyRepository lobbies, AdvisoryLock lock, @Value("${eregion.play.idle-hours:12}") long idleHours) {
		this.lobbies = lobbies;
		this.lock = lock;
		this.idleFor = Duration.ofHours(idleHours);
	}

	@Scheduled(initialDelayString = "${eregion.play.close-initial-delay-ms:60000}", fixedDelayString = "${eregion.play.close-every-ms:600000}")
	public void scheduled() {
		try {
			lock.runIfFree(LOCK_KEY, () -> closeIdle(Instant.now()));
		}
		catch (RuntimeException ex) {
			log.warn("Closing idle lobbies failed", ex);
		}
	}

	/** Returns how many lobbies were closed. */
	public int closeIdle(Instant now) {
		int closed = lobbies.closeIdle(LobbyRules.idleCutoff(now, idleFor));
		if (closed > 0) {
			log.info("Closed {} lobbies idle for {} hours", closed, idleFor.toHours());
		}
		return closed;
	}
}
