package io.eregion.proxy;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.stream.Stream;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import io.eregion.common.ApiException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Claude through Claude Code on this machine, on the Claude subscription it is signed in with. No API key: each call runs
 * {@code claude -p} headless and reads its JSON result. Meant for one person running Eregion on their own computer; the
 * assistant is limited to the accounts listed in {@code EREGION_ASSISTANT_USERS}.
 *
 * <p>Each call is isolated from the machine's own Claude Code setup: no tools, no skills or slash commands, no MCP servers,
 * no settings files (so no hooks or plugins), no saved session, and an empty working directory, so nothing but the system
 * prompt and the request shapes the answer. API-key variables are removed from the child's environment so the call always
 * uses the subscription login.
 */
@Component
public class ClaudeCodeClient implements LlmClient {

	private static final Logger log = LoggerFactory.getLogger(ClaudeCodeClient.class);
	private static final JsonMapper JSON = JsonMapper.builder().build();

	/** Removed from the child's environment: with any of these set, Claude Code would bill an API account instead of the subscription. */
	static final List<String> SCRUBBED_ENV = List.of("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "CLAUDE_CODE_USE_BEDROCK",
			"CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY");

	private final String command;
	private final String model;
	private final String effort;
	private final long timeoutSeconds;

	public ClaudeCodeClient(@Value("${eregion.llm.command:claude}") String command, @Value("${eregion.llm.model:opus}") String model,
			@Value("${eregion.llm.effort:high}") String effort, @Value("${eregion.llm.timeout-seconds:300}") long timeoutSeconds) {
		this.command = command;
		this.model = model;
		this.effort = effort;
		this.timeoutSeconds = timeoutSeconds;
	}

	@Override
	public String complete(String system, String user) {
		return run(system, user, null, null);
	}

	@Override
	public String chat(String system, List<Turn> turns) {
		return run(system, transcript(turns), null, null);
	}

	/**
	 * The image is written next to the system prompt in the call's own empty folder, and Claude Code gets the Read tool, which is
	 * how it looks at images, and nothing else.
	 */
	@Override
	public String completeWithImage(String system, String user, byte[] image, String mediaType) {
		return run(system, user, image, mediaType);
	}

	/** The file name a render is written under, by its media type. */
	static String imageName(String mediaType) {
		return switch (mediaType == null ? "" : mediaType) {
			case "image/jpeg" -> "render.jpg";
			case "image/webp" -> "render.webp";
			case "image/gif" -> "render.gif";
			default -> "render.png";
		};
	}

	@Override
	public String modelName() {
		return "claude-code/" + model;
	}

	/** The command line for one isolated, headless call. The request itself goes in on standard input. */
	static List<String> arguments(String command, String model, String effort, Path systemFile) {
		return arguments(command, model, effort, systemFile, false);
	}

	/** @param readImage give the call the Read tool (and only that), so it can open the image in its folder */
	static List<String> arguments(String command, String model, String effort, Path systemFile, boolean readImage) {
		var args = new ArrayList<>(List.of(command, "-p",
				"--output-format", "json",
				"--model", model,
				"--effort", effort,
				"--system-prompt-file", systemFile.toString(),
				"--tools", readImage ? "Read" : ""));
		if (readImage) {
			args.addAll(List.of("--allowedTools", "Read"));
		}
		args.addAll(List.of("--disable-slash-commands",
				"--strict-mcp-config",
				"--setting-sources", "",
				"--no-session-persistence"));
		return List.copyOf(args);
	}

	/** Headless mode takes one message, so a chat is sent as its transcript with the last player message to answer. */
	static String transcript(List<Turn> turns) {
		if (turns.size() == 1 && !"assistant".equals(turns.get(0).role())) {
			return turns.get(0).content();
		}
		var out = new StringBuilder("The conversation so far, oldest first:\n\n");
		for (Turn turn : turns) {
			out.append("assistant".equals(turn.role()) ? "You: " : "Player: ").append(turn.content().strip()).append("\n\n");
		}
		return out.append("Reply to the player's last message.").toString();
	}

	static void scrub(Map<String, String> environment) {
		SCRUBBED_ENV.forEach(environment::remove);
	}

	/** The answer text from Claude Code's JSON result, or a clear error when it could not answer. */
	static String resultOf(String output) {
		JsonNode root;
		try {
			root = JSON.readTree(output);
		}
		catch (RuntimeException ex) {
			throw ApiException.unavailable("Claude Code answered something that is not its JSON result. Try again.");
		}
		String result = root.path("result").asString("");
		if (root.path("is_error").asBoolean(false)) {
			throw ApiException.unavailable("Claude Code could not answer: " + (result.isBlank() ? "unknown error" : result.strip())
					+ ". If it is signed out, run claude in a terminal and log in.");
		}
		if (!"success".equals(root.path("subtype").asString("success"))) {
			throw ApiException.unavailable("Claude Code stopped before answering (" + root.path("subtype").asString("") + "). Try again.");
		}
		if (result.isBlank()) {
			throw ApiException.unavailable("Claude Code returned an empty answer. Try again.");
		}
		return result;
	}

	private String run(String system, String user, byte[] image, String mediaType) {
		Path dir = null;
		Process process = null;
		try {
			dir = Files.createTempDirectory("eregion-claude-");
			Path systemFile = dir.resolve("system.md");
			Files.writeString(systemFile, system, StandardCharsets.UTF_8);
			String request = user;
			if (image != null) {
				Path imageFile = dir.resolve(imageName(mediaType));
				Files.write(imageFile, image);
				request = user + "\n\n# The render\n\nThe render is the image file " + imageFile + ". Open it with the Read tool and look at it "
						+ "closely before you answer. Use no other tool.\n";
			}
			var builder = new ProcessBuilder(arguments(command, model, effort, systemFile, image != null))
					.directory(dir.toFile())
					.redirectError(dir.resolve("stderr.txt").toFile());
			scrub(builder.environment());
			process = builder.start();
			Process started = process;
			var output = CompletableFuture.supplyAsync(() -> readAll(started));
			try (var in = process.getOutputStream()) {
				in.write(request.getBytes(StandardCharsets.UTF_8));
			}
			if (!process.waitFor(timeoutSeconds, TimeUnit.SECONDS)) {
				process.destroyForcibly();
				throw ApiException.unavailable("Claude Code took longer than " + timeoutSeconds + " seconds. Try again.");
			}
			String text = output.get(10, TimeUnit.SECONDS);
			if (process.exitValue() != 0 && text.isBlank()) {
				String stderr = Files.readString(dir.resolve("stderr.txt"), StandardCharsets.UTF_8).strip();
				log.warn("Claude Code exited {}: {}", process.exitValue(), stderr);
				throw ApiException.unavailable("Claude Code failed (exit " + process.exitValue() + ")"
						+ (stderr.isEmpty() ? "" : ": " + abbreviate(stderr)) + ".");
			}
			return resultOf(text);
		}
		catch (IOException ex) {
			log.warn("Could not run Claude Code: {}", ex.toString());
			throw ApiException.unavailable("Claude Code could not be started. Install it and log in, or set EREGION_LLM_COMMAND to its full path.");
		}
		catch (InterruptedException ex) {
			Thread.currentThread().interrupt();
			throw ApiException.unavailable("The request was interrupted. Try again.");
		}
		catch (ExecutionException | TimeoutException ex) {
			throw ApiException.unavailable("Claude Code's answer could not be read. Try again.");
		}
		finally {
			if (process != null && process.isAlive()) {
				process.destroyForcibly();
			}
			delete(dir);
		}
	}

	private static String readAll(Process process) {
		try (var stdout = process.getInputStream()) {
			return new String(stdout.readAllBytes(), StandardCharsets.UTF_8);
		}
		catch (IOException ex) {
			throw new UncheckedIOException(ex);
		}
	}

	private static String abbreviate(String text) {
		return text.length() <= 300 ? text : text.substring(0, 300) + "…";
	}

	private static void delete(Path dir) {
		if (dir == null) {
			return;
		}
		try (Stream<Path> paths = Files.walk(dir)) {
			for (Path path : new ArrayList<>(paths.sorted(Comparator.reverseOrder()).toList())) {
				Files.deleteIfExists(path);
			}
		}
		catch (IOException ex) {
			log.debug("Could not remove {}: {}", dir, ex.toString());
		}
	}
}
