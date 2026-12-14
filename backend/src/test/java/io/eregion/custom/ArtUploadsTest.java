package io.eregion.custom;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockMultipartFile;

import io.eregion.common.ApiException;
import io.eregion.support.PostgresTest;

/** The per-player limits on uploaded images hold when one player uploads several at the same moment. */
class ArtUploadsTest extends PostgresTest {

	private static final byte[] PNG = png(50, 70);

	private static byte[] png(int width, int height) {
		try {
			var out = new java.io.ByteArrayOutputStream();
			javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(width, height, java.awt.image.BufferedImage.TYPE_INT_RGB), "png", out);
			return out.toByteArray();
		}
		catch (java.io.IOException ex) {
			throw new IllegalStateException(ex);
		}
	}

	private static UUID user() {
		return jdbc.sql("INSERT INTO users (email, password_hash, display_name) VALUES (:e, 'x', 'Uploader') RETURNING id")
				.param("e", "uploads-" + UUID.randomUUID() + "@example.com").query(UUID.class).single();
	}

	private static UUID card() {
		return jdbc.sql("INSERT INTO cards (scryfall_id, name, type_line, primary_type) VALUES (gen_random_uuid(), :n, 'Creature', 'Creature') RETURNING id")
				.param("n", "Upload Race " + UUID.randomUUID()).query(UUID.class).single();
	}

	private static void existing(UUID user, UUID card, int rows, long bytesEach) {
		jdbc.sql("""
				INSERT INTO custom_printings (user_id, card_id, label, content_type, data, size_bytes)
				SELECT :user, :card, 'old ' || n, 'image/png', '\\x00'::bytea, :size FROM generate_series(1, :rows) AS n
				""").param("user", user).param("card", card).param("rows", rows).param("size", bytesEach).update();
	}

	private static void pause() {
		try {
			Thread.sleep(300);
		}
		catch (InterruptedException ex) {
			Thread.currentThread().interrupt();
		}
	}

	/**
	 * n uploads by one player released together. The row is written slowly, so without a lock every upload passes the
	 * checks before any row lands. Returns how many were stored; the rest must be refused with 409.
	 */
	private static int together(int n, ArtUploads uploads, UUID user, UUID card) throws Exception {
		CustomPrintingRepository repository = new CustomPrintingRepository(jdbc);
		ArtUploads.Quota quota = new ArtUploads.Quota(() -> repository.count(user), CustomPrintingController.MAX_PER_USER, "custom arts");
		ArtUploads.Row slowInsert = (image, inDatabase) -> {
			pause();
			return repository.insert(user, card, "new", image.contentType(), image.data(), inDatabase);
		};
		ExecutorService pool = Executors.newFixedThreadPool(n);
		CountDownLatch go = new CountDownLatch(1);
		List<Future<Boolean>> results = new ArrayList<>();
		for (int i = 0; i < n; i++) {
			results.add(pool.submit(() -> {
				go.await();
				try {
					uploads.store(user, new MockMultipartFile("file", "a.png", "image/png", PNG), quota, slowInsert, repository::delete);
					return true;
				}
				catch (ApiException ex) {
					assertThat(ex.status()).isEqualTo(HttpStatus.CONFLICT);
					return false;
				}
			}));
		}
		go.countDown();
		int stored = 0;
		for (Future<Boolean> result : results) {
			stored += result.get() ? 1 : 0;
		}
		pool.shutdown();
		return stored;
	}

	@Test
	void uploadsAtTheSameMomentCannotPassTheCountLimit() throws Exception {
		UUID user = user();
		UUID card = card();
		existing(user, card, CustomPrintingController.MAX_PER_USER - 1, 1);

		int stored = together(5, CustomPrintingControllerTest.uploads("", 100), user, card);

		assertThat(stored).isEqualTo(1);
		assertThat(new CustomPrintingRepository(jdbc).count(user)).isEqualTo(CustomPrintingController.MAX_PER_USER);
	}

	@Test
	void uploadsAtTheSameMomentCannotPassThePlayersBytes() throws Exception {
		UUID user = user();
		UUID card = card();
		// Room for one more image of this size under 1 MB, not two.
		existing(user, card, 1, 1024 * 1024 - PNG.length - PNG.length / 2);

		int stored = together(4, CustomPrintingControllerTest.uploads("", 1), user, card);

		assertThat(stored).isEqualTo(1);
		long bytes = jdbc.sql("SELECT SUM(size_bytes) FROM custom_printings WHERE user_id = :u").param("u", user).query(Long.class).single();
		assertThat(bytes).isLessThanOrEqualTo(1024 * 1024);
	}
}
