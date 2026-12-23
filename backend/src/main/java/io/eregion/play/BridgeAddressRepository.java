package io.eregion.play;

import java.time.Instant;
import java.util.Optional;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** The one public address the play bridge last announced, and when. */
@Repository
public class BridgeAddressRepository {

	public record AddressRow(String url, Instant announcedAt) {
	}

	private final JdbcClient jdbc;

	public BridgeAddressRepository(JdbcClient jdbc) {
		this.jdbc = jdbc;
	}

	public Optional<AddressRow> current() {
		return jdbc.sql("SELECT url, announced_at FROM play_bridge_address WHERE id = 1")
				.query((rs, n) -> new AddressRow(rs.getString("url"), rs.getTimestamp("announced_at").toInstant()))
				.optional();
	}

	/** Stores the address and its time; returns the address it replaced, if any, so a change can be logged. */
	public Optional<String> save(String url, Instant at) {
		Optional<String> before = jdbc.sql("SELECT url FROM play_bridge_address WHERE id = 1 FOR UPDATE").query(String.class).optional();
		jdbc.sql("""
				INSERT INTO play_bridge_address (id, url, announced_at) VALUES (1, :url, :at)
				ON CONFLICT (id) DO UPDATE SET url = EXCLUDED.url, announced_at = EXCLUDED.announced_at
				""")
				.param("url", url)
				.param("at", java.sql.Timestamp.from(at))
				.update();
		return before;
	}
}
