package io.eregion.card;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.Optional;
import java.util.function.Consumer;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

import tools.jackson.databind.json.JsonMapper;

@Component
public class ScryfallClient {

	/**
	 * Scryfall allows 2 requests a second on /cards/search, /cards/named and /cards/collection, which is every endpoint this client
	 * uses. Every call keeps that gap.
	 */
	private static final long MIN_GAP_MS = 500;
	/** How long Scryfall shuts us out after a 429 when it does not say. */
	private static final long DEFAULT_COOL_DOWN_MS = 30_000;

	/** Thrown instead of calling Scryfall while it is still shutting us out after a 429. Calling anyway risks a ban. */
	public static class BusyException extends RuntimeException {

		private final long waitMs;

		BusyException(long waitMs) {
			super("Scryfall is rate limiting us for another " + waitMs + " ms");
			this.waitMs = waitMs;
		}

		public long waitMs() {
			return waitMs;
		}
	}

	private static final JsonMapper JSON = JsonMapper.builder().build();

	private final RestClient http;
	private final String userAgent;
	/** A plain client for bulk-data downloads, which live on a different host (Scryfall's CDN) and are not rate-limited like the API. */
	private final HttpClient bulkHttp = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(15)).build();
	private long lastCallAt;
	/** When Scryfall answers 429 we stay away until this time. */
	private volatile long coolUntil;
	/** The gap the background tag sync keeps between its requests: wider than a user's, so a person searching is never stuck behind it. */
	private final long syncGapMs;

	public ScryfallClient(@Value("${eregion.scryfall.user-agent}") String userAgent,
			@Value("${eregion.scryfall.sync-gap-ms:250}") long syncGapMs) {
		this.userAgent = userAgent;
		this.syncGapMs = syncGapMs;
		// Searches and imports call Scryfall while a person waits, so a hung answer must not hold the request forever.
		var requests = new org.springframework.http.client.JdkClientHttpRequestFactory(
				HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build());
		requests.setReadTimeout(Duration.ofSeconds(15));
		this.http = RestClient.builder()
				.requestFactory(requests)
				.baseUrl("https://api.scryfall.com")
				.defaultHeader("User-Agent", userAgent)
				.defaultHeader("Accept", MediaType.APPLICATION_JSON_VALUE)
				.requestInterceptor((request, body, execution) -> {
					var response = execution.execute(request, body);
					if (response.getStatusCode().value() == 429) {
						coolUntil = System.currentTimeMillis() + retryAfterMs(response.getHeaders().getFirst("Retry-After"));
					}
					return response;
				})
				.build();
	}

	/**
	 * Exact-name lookup. Scryfall answers 404 with an error object for unknown names,
	 * which deserializes to a card with no id, so it is filtered out here.
	 */
	public Optional<ScryfallCard> named(String exactName) {
		throttle();
		ScryfallCard body = http.get()
				.uri(uri -> uri.path("/cards/named").queryParam("exact", exactName).build())
				.retrieve()
				.onStatus(status -> status.value() == 404, (request, response) -> {
					// Not an error for us: see the filter below.
				})
				.body(ScryfallCard.class);
		return Optional.ofNullable(body).filter(card -> card.id() != null);
	}

	/** Name search, one card per name, alphabetical, capped at {@code max}. No matches is an empty list. */
	public List<ScryfallCard> search(String scryfallQuery, int max) {
		throttle();
		ScryfallList body = http.get()
				.uri(uri -> uri.path("/cards/search")
						.queryParam("q", scryfallQuery)
						.queryParam("unique", "cards")
						.queryParam("order", "name")
						.queryParam("dir", "asc")
						.build())
				.retrieve()
				.onStatus(status -> status.value() == 404, (request, response) -> {
					// "No cards match" comes back as 404 with an error object that has no data.
				})
				.body(ScryfallList.class);
		if (body == null || body.data() == null) {
			return List.of();
		}
		return body.data().stream().filter(card -> card.id() != null).limit(max).toList();
	}

	/**
	 * The names of every card a search matches, following Scryfall's pages until they run out or {@code maxPages} is reached.
	 * Used by the functional tag sync, where one tag can have thousands of cards. A search that matches nothing is an empty list.
	 */
	public List<String> searchNames(String scryfallQuery, int maxPages) {
		List<String> names = new java.util.ArrayList<>();
		ScryfallList page = backingOff(() -> http.get()
				.uri(uri -> uri.path("/cards/search")
						.queryParam("q", scryfallQuery)
						.queryParam("unique", "cards")
						.queryParam("order", "name")
						.build())
				.retrieve()
				.onStatus(status -> status.value() == 404, (request, response) -> {
					// "No cards match" comes back as 404 with an error object that has no data.
				})
				.body(ScryfallList.class));
		for (int fetched = 1; page != null && page.data() != null; fetched++) {
			page.data().stream().filter(card -> card.id() != null).forEach(card -> names.add(card.name()));
			if (!Boolean.TRUE.equals(page.has_more()) || page.next_page() == null || fetched >= maxPages) {
				break;
			}
			String next = page.next_page();
			page = backingOff(() -> http.get().uri(java.net.URI.create(next)).retrieve().body(ScryfallList.class));
		}
		return names;
	}

	/** Runs a request through the throttle. When Scryfall answers 429 it waits as long as it asks, then tries again a few times. */
	private <T> T backingOff(java.util.function.Supplier<T> request) {
		for (int attempt = 1;; attempt++) {
			try {
				throttle(syncGapMs);
				return request.get();
			}
			catch (BusyException | org.springframework.web.client.HttpClientErrorException.TooManyRequests ex) {
				long wait = coolUntil - System.currentTimeMillis();
				if (attempt >= 4) {
					throw ex;
				}
				try {
					Thread.sleep(Math.min(Math.max(wait, 1_000), 120_000));
				}
				catch (InterruptedException interrupted) {
					Thread.currentThread().interrupt();
					throw ex;
				}
			}
		}
	}

	/**
	 * One page (up to 175 cards) of a search, one card per name, in the order asked for. Scryfall's own page number is used, so the
	 * caller pages through it. No matches is an empty list. A search Scryfall cannot read raises a 400 error.
	 */
	public ScryfallList searchPage(String scryfallQuery, String order, String dir, int page) {
		throttle();
		ScryfallList body = http.get()
				.uri(uri -> uri.path("/cards/search")
						.queryParam("q", scryfallQuery)
						.queryParam("unique", "cards")
						.queryParam("order", order)
						.queryParam("dir", dir)
						.queryParam("page", page)
						.build())
				.retrieve()
				.onStatus(status -> status.value() == 404, (request, response) -> {
					// "No cards match" comes back as 404 with an error object that has no data.
				})
				.body(ScryfallList.class);
		return body == null ? new ScryfallList(List.of(), false, null, 0) : body;
	}

	/** Fuzzy name lookup, for typos and names that are close but not exact. */
	public Optional<ScryfallCard> fuzzy(String name) {
		throttle();
		ScryfallCard body = http.get()
				.uri(uri -> uri.path("/cards/named").queryParam("fuzzy", name).build())
				.retrieve()
				.onStatus(status -> status.value() == 404, (request, response) -> {
					// Unknown or ambiguous names answer 404 with an error object, filtered below.
				})
				.body(ScryfallCard.class);
		return Optional.ofNullable(body).filter(card -> card.id() != null);
	}

	/**
	 * Every paper printing of a card, newest first, following Scryfall's pages (175 cards each) up to {@code max}. A printing comes
	 * in English when one exists and otherwise in its only language, as on Scryfall's own site, so printings made only in another
	 * language (the Hobbit's runic cards, Japanese-only alternate arts) are not lost.
	 */
	public List<ScryfallCard> printings(String exactName, int max) {
		throttle();
		ScryfallList first = http.get()
				.uri(uri -> uri.path("/cards/search")
						.queryParam("q", printingsQuery(exactName))
						.queryParam("unique", "prints")
						.queryParam("order", "released")
						.queryParam("dir", "desc")
						.build())
				.retrieve()
				.onStatus(status -> status.value() == 404, (request, response) -> {
					// "No cards match" comes back as 404 with an error object that has no data.
				})
				.body(ScryfallList.class);
		return collectPages(first, next -> {
			throttle();
			return http.get().uri(URI.create(next)).retrieve().body(ScryfallList.class);
		}, max);
	}

	/** The search for every printing of exactly this name. No lang: filter, which would hide printings that have no English version. */
	static String printingsQuery(String exactName) {
		return "!\"" + exactName.replace("\"", " ").trim() + "\" game:paper";
	}

	/** The cards of a search, page after page, until Scryfall has no more or {@code max} is reached. Cards without an id are skipped. */
	static List<ScryfallCard> collectPages(ScryfallList first, java.util.function.Function<String, ScryfallList> fetchNext, int max) {
		List<ScryfallCard> found = new java.util.ArrayList<>();
		for (ScryfallList page = first; page != null && page.data() != null; page = fetchNext.apply(page.next_page())) {
			for (ScryfallCard card : page.data()) {
				if (card.id() != null) {
					found.add(card);
					if (found.size() >= max) {
						return found;
					}
				}
			}
			if (!Boolean.TRUE.equals(page.has_more()) || page.next_page() == null) {
				break;
			}
		}
		return found;
	}

	public record CollectionResult(List<ScryfallCard> data, List<NameIdentifier> not_found) {
	}

	public record NameIdentifier(String name) {
	}

	private record CollectionRequest(List<java.util.Map<String, String>> identifiers) {
	}

	/** Looks up to 75 cards by name in one request. Names Scryfall does not know come back in not_found. */
	public CollectionResult collection(List<String> names) {
		return lookup(names.stream().map(name -> java.util.Map.of("name", name)).toList());
	}

	/** Looks up to 75 cards by Scryfall id, which is how stored prices are refreshed. */
	public CollectionResult collectionByIds(List<java.util.UUID> ids) {
		return lookup(ids.stream().map(id -> java.util.Map.of("id", id.toString())).toList());
	}

	private CollectionResult lookup(List<java.util.Map<String, String>> identifiers) {
		throttle();
		CollectionRequest request = new CollectionRequest(identifiers);
		CollectionResult body = http.post()
				.uri("/cards/collection")
				.contentType(MediaType.APPLICATION_JSON)
				.body(request)
				.retrieve()
				.body(CollectionResult.class);
		if (body == null) {
			return new CollectionResult(List.of(), List.of());
		}
		return new CollectionResult(
				body.data() == null ? List.of() : body.data().stream().filter(card -> card.id() != null).toList(),
				body.not_found() == null ? List.of() : body.not_found());
	}

	/** Scryfall serves bulk files gzip-compressed, one JSON object per line ("jsonl"), not as one big JSON array. */
	public record BulkDataEntry(String type, String jsonl_download_uri) {
	}

	public record BulkDataList(List<BulkDataEntry> data) {
	}

	/** The current gzipped JSON-Lines download URL for one bulk-data file, such as "oracle_cards": one row per unique card name. */
	public String bulkDataUri(String type) {
		throttle();
		BulkDataList body = http.get().uri("/bulk-data").retrieve().body(BulkDataList.class);
		if (body == null || body.data() == null) {
			throw new IllegalStateException("Scryfall's bulk-data list came back empty");
		}
		return body.data().stream()
				.filter(entry -> type.equals(entry.type()) && entry.jsonl_download_uri() != null)
				.map(BulkDataEntry::jsonl_download_uri)
				.findFirst()
				.orElseThrow(() -> new IllegalStateException("No bulk-data file of type " + type));
	}

	/**
	 * Feeds a bulk-data file from Scryfall's CDN into {@code consumer}, one card at a time, without holding the whole
	 * file (tens of megabytes) in memory. The file is gzip-compressed JSON-Lines: one card object per line. These
	 * downloads are not rate-limited the way the API is, so this does not go through {@link #throttle()}.
	 *
	 * The compressed file is saved to a temporary file first and read from there. Read straight off the connection, the
	 * download lasts as long as storing every card does, and on a slow server (a tenth of a CPU, a database across the
	 * network) Scryfall's CDN gives up on the slow reader part way through ("RST_STREAM: Protocol error").
	 */
	public void streamBulkData(String uri, Consumer<ScryfallCard> consumer) {
		HttpRequest request = HttpRequest.newBuilder(URI.create(uri)).header("User-Agent", userAgent).header("Accept", "application/json").build();
		Path file = null;
		try {
			file = Files.createTempFile("scryfall-bulk-", ".jsonl.gz");
			HttpResponse<Path> response = bulkHttp.send(request, HttpResponse.BodyHandlers.ofFile(file));
			if (response.statusCode() != 200) {
				throw new IllegalStateException("Bulk data download answered " + response.statusCode());
			}
			readBulkFile(file, consumer);
		}
		catch (IOException ex) {
			throw new UncheckedIOException(ex);
		}
		catch (InterruptedException ex) {
			Thread.currentThread().interrupt();
			throw new IllegalStateException("Interrupted while downloading bulk data", ex);
		}
		finally {
			if (file != null) {
				try {
					Files.deleteIfExists(file);
				}
				catch (IOException ex) {
					// A leftover temporary file is harmless.
				}
			}
		}
	}

	/** Reads a gzip-compressed JSON-Lines bulk file, one card per line, into {@code consumer}. */
	static void readBulkFile(Path file, Consumer<ScryfallCard> consumer) throws IOException {
		try (InputStream raw = Files.newInputStream(file);
				java.util.zip.GZIPInputStream gzip = new java.util.zip.GZIPInputStream(raw);
				java.io.BufferedReader reader = new java.io.BufferedReader(new java.io.InputStreamReader(gzip, java.nio.charset.StandardCharsets.UTF_8))) {
			String line;
			while ((line = reader.readLine()) != null) {
				if (!line.isBlank()) {
					consumer.accept(JSON.readValue(line, ScryfallCard.class));
				}
			}
		}
	}

	private void throttle() {
		throttle(MIN_GAP_MS);
	}

	/** Milliseconds to stay away after a 429, from Scryfall's Retry-After seconds when it sends them. */
	static long retryAfterMs(String header) {
		if (header != null && header.trim().matches("\\d+")) {
			return Math.min(Long.parseLong(header.trim()), 120) * 1000;
		}
		return DEFAULT_COOL_DOWN_MS;
	}

	private synchronized void throttle(long gapMs) {
		long cooling = coolUntil - System.currentTimeMillis();
		if (cooling > 0) {
			throw new BusyException(cooling);
		}
		long wait = lastCallAt + gapMs - System.currentTimeMillis();
		if (wait > 0) {
			try {
				Thread.sleep(wait);
			}
			catch (InterruptedException ex) {
				Thread.currentThread().interrupt();
			}
		}
		lastCallAt = System.currentTimeMillis();
	}
}
