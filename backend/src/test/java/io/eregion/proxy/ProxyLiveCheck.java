package io.eregion.proxy;

import java.util.Arrays;
import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import io.eregion.proxy.ProxyDtos.CardFacts;
import io.eregion.proxy.ProxyDtos.DeckMemory;
import io.eregion.proxy.ProxyDtos.Draft;
import io.eregion.proxy.ProxyDtos.Mode;

/**
 * A manual check of real output quality, not part of the test suite: runs the real engine (Claude Code on this machine)
 * against a deck in the local database and prints what it writes. Nothing is saved. Run it with
 * {@code ./mvnw test -Dtest=ProxyLiveCheck -Deregion.live=true -Deregion.live.deck=<deck id> -Deregion.live.cards="Card A|Card B"}.
 */
@EnabledIfSystemProperty(named = "eregion.live", matches = "true")
class ProxyLiveCheck {

	@Test
	void printWhatTheEngineWritesForTheseCards() {
		UUID deck = UUID.fromString(System.getProperty("eregion.live.deck"));
		var jdbc = JdbcClient.create(new DriverManagerDataSource("jdbc:postgresql://localhost:5432/eregion", "eregion", "eregion"));
		var proxies = new ProxyRepository(jdbc);
		String lore = jdbc.sql("SELECT lore FROM decks WHERE id = :d").param("d", deck).query(String.class).single();
		var prompts = new ProxyPromptService(new ClaudeCodeClient("claude", System.getProperty("eregion.live.model", "opus"), "high", 600));

		for (String name : Arrays.stream(System.getProperty("eregion.live.cards").split("\\|")).map(String::strip).toList()) {
			var row = jdbc.sql("SELECT id, name, mana_cost, type_line, colors, oracle_text FROM cards WHERE name = :n LIMIT 1").param("n", name)
					.query((rs, i) -> new Object[] { rs.getObject("id", UUID.class), new CardFacts(rs.getString("name"), rs.getString("mana_cost"),
							rs.getString("type_line"), rs.getString("colors"), rs.getString("oracle_text")) })
					.single();
			UUID cardId = (UUID) row[0];
			var memory = new DeckMemory(proxies.artRules(deck), proxies.lessons(deck).stream().map(ProxyDtos.Lesson::lesson).toList(),
					proxies.designs(deck, cardId, 1, 12));
			String colours = System.getProperty("eregion.live.palette", "");
			var direction = new ProxyDtos.Direction(System.getProperty("eregion.live.premise"), System.getProperty("eregion.live.character"),
					System.getProperty("eregion.live.race"), null, colours.isBlank() ? List.of() : Arrays.asList(colours.split(",")),
					System.getProperty("eregion.live.background"));
			if (Boolean.getBoolean("eregion.live.pitches")) {
				var pitches = prompts.pitches(lore, (CardFacts) row[1], Mode.NICKNAME, proxies.picks(deck, cardId, 1), false, false, false, null, memory, direction);
				System.out.println("\n===== " + name + " (pitches)\nSUBJECT: " + pitches.subject() + "\nMOMENT: " + pitches.moment());
				pitches.pitches().forEach(p -> System.out.println("- " + p));
				continue;
			}
			Draft draft = prompts.generate(lore, (CardFacts) row[1], Mode.NICKNAME, proxies.picks(deck, cardId, 1), null, null, false, false, false, null,
					memory, direction);
			System.out.println("\n===== " + name + "\nNAME: " + draft.nickname() + "\nWHO: " + draft.character().who() + "\nPROMPT: " + draft.prompt() + "\n");
		}
	}
}
