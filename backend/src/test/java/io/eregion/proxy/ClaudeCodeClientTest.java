package io.eregion.proxy;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.HashMap;
import java.util.List;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.DisabledOnOs;
import org.junit.jupiter.api.condition.OS;
import org.junit.jupiter.api.io.TempDir;

import io.eregion.common.ApiException;

class ClaudeCodeClientTest {

	@TempDir
	Path temp;

	@Test
	void eachCallIsHeadlessAndIsolatedFromTheMachinesOwnSetup() {
		var args = ClaudeCodeClient.arguments("claude", "opus", "high", Path.of("/tmp/system.md"));

		assertThat(args).startsWith("claude", "-p");
		assertThat(String.join(" ", args)).contains("--output-format json").contains("--model opus").contains("--effort high")
				.contains("--system-prompt-file /tmp/system.md").contains("--disable-slash-commands").contains("--strict-mcp-config")
				.contains("--no-session-persistence");
		assertThat(args).containsSubsequence("--tools", "").containsSubsequence("--setting-sources", "");
	}

	@Test
	void anImageCallGetsTheReadToolAndNothingElse() {
		var args = ClaudeCodeClient.arguments("claude", "opus", "high", Path.of("/tmp/system.md"), true);

		assertThat(args).containsSubsequence("--tools", "Read").containsSubsequence("--allowedTools", "Read");
		assertThat(ClaudeCodeClient.imageName("image/jpeg")).isEqualTo("render.jpg");
	}

	@Test
	@DisabledOnOs(OS.WINDOWS)
	void theImageIsWrittenWhereTheCallCanReadIt() throws IOException {
		// Stands in for claude: answers with the size of the render file named in the request.
		Path fake = script("""
				#!/bin/sh
				request=$(cat)
				file=$(printf '%s' "$request" | sed -n 's/.*image file \\([^ ]*render\\.png\\).*/\\1/p' | head -1)
				size=$(wc -c < "$file" | tr -d ' ')
				printf '{"type":"result","subtype":"success","is_error":false,"result":"%s bytes"}' "$size"
				""");
		var client = new ClaudeCodeClient(fake.toString(), "opus", "high", 30);

		assertThat(client.completeWithImage("s", "look", new byte[] { 1, 2, 3, 4, 5 }, "image/png")).isEqualTo("5 bytes");
	}

	@Test
	void apiKeysAreRemovedSoTheSubscriptionIsUsed() {
		var env = new HashMap<String, String>();
		env.put("ANTHROPIC_API_KEY", "sk-ant-x");
		env.put("ANTHROPIC_AUTH_TOKEN", "t");
		env.put("PATH", "/usr/bin");

		ClaudeCodeClient.scrub(env);

		assertThat(env).containsOnlyKeys("PATH");
	}

	@Test
	void aChatIsSentAsItsTranscript() {
		assertThat(ClaudeCodeClient.transcript(List.of(new LlmClient.Turn("user", "hello")))).isEqualTo("hello");
		assertThat(ClaudeCodeClient.transcript(List.of(new LlmClient.Turn("user", "idea?"), new LlmClient.Turn("assistant", "a tower"),
				new LlmClient.Turn("user", "darker"))))
				.contains("Player: idea?").contains("You: a tower").contains("Player: darker").endsWith("Reply to the player's last message.");
	}

	@Test
	void theResultTextIsReturned() {
		assertThat(ClaudeCodeClient.resultOf("{\"type\":\"result\",\"subtype\":\"success\",\"is_error\":false,\"result\":\"{\\\"prompt\\\":\\\"x\\\"}\"}"))
				.isEqualTo("{\"prompt\":\"x\"}");
	}

	@Test
	void anErrorResultIsReportedWithItsReason() {
		assertThatThrownBy(() -> ClaudeCodeClient.resultOf("{\"type\":\"result\",\"subtype\":\"success\",\"is_error\":true,\"result\":\"Not logged in\"}"))
				.isInstanceOf(ApiException.class).hasMessageContaining("Not logged in").hasMessageContaining("log in");
		assertThatThrownBy(() -> ClaudeCodeClient.resultOf("not json")).isInstanceOf(ApiException.class);
		assertThatThrownBy(() -> ClaudeCodeClient.resultOf("{\"type\":\"result\",\"subtype\":\"error_max_turns\",\"is_error\":false,\"result\":\"\"}"))
				.isInstanceOf(ApiException.class).hasMessageContaining("error_max_turns");
	}

	@Test
	@DisabledOnOs(OS.WINDOWS)
	void theRequestGoesInOnStandardInputAndTheAnswerComesBack() throws IOException {
		// Stands in for claude: echoes the request it read and the system prompt file it was given.
		Path fake = script("""
				#!/bin/sh
				request=$(cat)
				while [ "$1" != "--system-prompt-file" ]; do shift; done
				system=$(cat "$2")
				printf '{"type":"result","subtype":"success","is_error":false,"result":"%s / %s"}' "$system" "$request"
				""");
		var client = new ClaudeCodeClient(fake.toString(), "opus", "high", 30);

		assertThat(client.complete("THE RULES", "THE CARD")).isEqualTo("THE RULES / THE CARD");
	}

	@Test
	@DisabledOnOs(OS.WINDOWS)
	void aFailedRunNamesTheProblem() throws IOException {
		Path failing = script("""
				#!/bin/sh
				cat > /dev/null
				echo "something broke" >&2
				exit 3
				""");
		var client = new ClaudeCodeClient(failing.toString(), "opus", "high", 30);

		assertThatThrownBy(() -> client.complete("s", "u")).isInstanceOf(ApiException.class).hasMessageContaining("exit 3")
				.hasMessageContaining("something broke");
	}

	@Test
	void aMissingCommandSaysHowToFixIt() {
		var client = new ClaudeCodeClient(temp.resolve("no-such-claude").toString(), "opus", "high", 30);

		assertThatThrownBy(() -> client.complete("s", "u")).isInstanceOf(ApiException.class).hasMessageContaining("EREGION_LLM_COMMAND");
	}

	private Path script(String body) throws IOException {
		Path file = temp.resolve("fake-claude-" + System.nanoTime());
		Files.writeString(file, body);
		Files.setPosixFilePermissions(file, PosixFilePermissions.fromString("rwx------"));
		return file;
	}
}
