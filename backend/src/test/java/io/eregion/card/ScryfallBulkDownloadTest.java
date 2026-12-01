package io.eregion.card;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Stream;
import java.util.zip.GZIPOutputStream;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import com.sun.net.httpserver.HttpServer;

class ScryfallBulkDownloadTest {

	private HttpServer server;

	private static byte[] gzipLines(String... lines) throws IOException {
		ByteArrayOutputStream bytes = new ByteArrayOutputStream();
		try (OutputStream gzip = new GZIPOutputStream(bytes)) {
			gzip.write(String.join("\n", lines).getBytes(StandardCharsets.UTF_8));
		}
		return bytes.toByteArray();
	}

	/** Serves {@code body} with {@code status} once per request, then ends the connection, as the CDN does. */
	private String serve(int status, byte[] body) throws IOException {
		server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
		server.createContext("/oracle-cards.jsonl.gz", exchange -> {
			exchange.sendResponseHeaders(status, body.length);
			try (OutputStream out = exchange.getResponseBody()) {
				out.write(body);
			}
		});
		server.start();
		return "http://127.0.0.1:" + server.getAddress().getPort() + "/oracle-cards.jsonl.gz";
	}

	@AfterEach
	void stop() {
		if (server != null) {
			server.stop(0);
		}
	}

	private static long leftoverFiles() throws IOException {
		try (Stream<Path> files = Files.list(Path.of(System.getProperty("java.io.tmpdir")))) {
			return files.filter(f -> f.getFileName().toString().startsWith("scryfall-bulk-")).count();
		}
	}

	@Test
	void everyCardInTheFileReachesTheConsumerEvenWhenItIsSlow() throws Exception {
		String uri = serve(200, gzipLines(
				"{\"id\":\"00000000-0000-0000-0000-000000000001\",\"name\":\"Sol Ring\"}",
				"",
				"{\"id\":\"00000000-0000-0000-0000-000000000002\",\"name\":\"Kaalia of the Vast\"}",
				"{\"id\":\"00000000-0000-0000-0000-000000000003\",\"name\":\"Watery Grave\"}"));
		long before = leftoverFiles();
		List<String> names = new ArrayList<>();

		new ScryfallClient("Eregion test", 0).streamBulkData(uri, card -> {
			// Storing each card is slow on a small server; the download is already finished by then.
			try {
				Thread.sleep(50);
			}
			catch (InterruptedException ex) {
				Thread.currentThread().interrupt();
			}
			names.add(card.name());
		});

		assertThat(names).containsExactly("Sol Ring", "Kaalia of the Vast", "Watery Grave");
		assertThat(leftoverFiles()).as("the temporary file is removed").isEqualTo(before);
	}

	@Test
	void aFailedDownloadIsAnErrorAndLeavesNoFileBehind() throws Exception {
		String uri = serve(503, "busy".getBytes(StandardCharsets.UTF_8));
		long before = leftoverFiles();

		assertThatThrownBy(() -> new ScryfallClient("Eregion test", 0).streamBulkData(uri, card -> { }))
				.hasMessageContaining("503");
		assertThat(leftoverFiles()).isEqualTo(before);
	}
}
