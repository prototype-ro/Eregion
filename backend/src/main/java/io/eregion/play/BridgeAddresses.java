package io.eregion.play;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Locale;
import java.util.Set;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import io.eregion.common.TunnelAddress;
import io.eregion.play.PlayDtos.BridgeAddress;

/**
 * Where browsers reach the play bridge. The bridge runs on the owner's PC behind a Cloudflare quick tunnel whose
 * https://&lt;random&gt;.trycloudflare.com address changes on every restart, so the bridge announces it (on start and
 * every few minutes) and every ticket carries it. Only https addresses on trycloudflare.com, or on a host named in
 * EREGION_PLAY_BRIDGE_HOSTS, are taken: a stolen bridge secret must not be able to send players' tickets anywhere.
 * An address not announced again within the stale window counts as offline.
 */
@Service
public class BridgeAddresses {

	private static final Logger log = LoggerFactory.getLogger(BridgeAddresses.class);

	/** What a ticket says about the bridge: online with an address, offline (announced but gone quiet), or never announced. */
	public enum State {
		ONLINE, OFFLINE, UNANNOUNCED;

		public String wire() {
			return name().toLowerCase(Locale.ROOT);
		}
	}

	/** The address to put in a ticket (wss://host, or null) and the state. */
	public record Current(String socketUrl, State state) {
	}

	private final BridgeAddressRepository repository;
	private final Set<String> extraHosts;
	private final Duration staleAfter;
	private final Clock clock;

	@Autowired
	public BridgeAddresses(BridgeAddressRepository repository,
			@Value("${eregion.play.bridge-hosts:}") String extraHosts,
			@Value("${eregion.play.bridge-stale-minutes:15}") int staleMinutes) {
		this(repository, extraHosts, Duration.ofMinutes(staleMinutes), Clock.systemUTC());
	}

	BridgeAddresses(BridgeAddressRepository repository, String extraHosts, Duration staleAfter, Clock clock) {
		this.repository = repository;
		this.extraHosts = TunnelAddress.hosts(extraHosts);
		this.staleAfter = staleAfter;
		this.clock = clock;
	}

	/** The bridge announces its public address (a heartbeat when it is the same as before). */
	@Transactional
	public BridgeAddress announce(String url) {
		String clean = check(url, extraHosts);
		Instant now = clock.instant();
		boolean same = repository.save(clean, now).map(clean::equals).orElse(false);
		if (!same) {
			log.info("Play bridge announced a new public address: {}", clean);
		}
		return new BridgeAddress(clean, socketUrl(clean), now);
	}

	/** For a ticket: the bridge's socket address while it is fresh. */
	@Transactional(readOnly = true)
	public Current current() {
		return repository.current()
				.map(row -> Duration.between(row.announcedAt(), clock.instant()).compareTo(staleAfter) > 0
						? new Current(null, State.OFFLINE)
						: new Current(socketUrl(row.url()), State.ONLINE))
				.orElse(new Current(null, State.UNANNOUNCED));
	}

	/** The address as stored, https://host with no path, or 400 (see TunnelAddress.check). */
	static String check(String url, Set<String> extraHosts) {
		return TunnelAddress.check(url, extraHosts);
	}

	/** https://host becomes wss://host. */
	static String socketUrl(String httpsUrl) {
		return "wss://" + httpsUrl.substring("https://".length());
	}
}
