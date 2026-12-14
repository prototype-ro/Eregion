package io.eregion.custom;

import java.io.IOException;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.function.IntSupplier;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import io.eregion.admin.AdminAccess;
import io.eregion.common.AdvisoryLock;
import io.eregion.common.ApiException;

/**
 * The rules every image a player uploads follows, whatever it is for (card art, or a sleeve or playmat for the play
 * table), and where it goes. Every kind counts toward one budget per player and one for the site, since they fill the
 * same database or bucket; each kind keeps its own limit on how many a player may have. Admins (EREGION_ADMIN_EMAILS)
 * skip the per-player limits, so the site's owner can keep a deck's whole proxy set. The site limit still applies.
 *
 * One player's uploads take turns: the checks and the new row happen in one transaction under a lock on that player,
 * so uploads sent at the same moment cannot all pass a limit that only one of them fits. Different players do not
 * wait for each other, so the site-wide budget can be passed by as many images as arrive at the same instant.
 */
@Service
public class ArtUploads {

	static final int MAX_BYTES = 10 * 1024 * 1024;
	static final int MAX_LABEL = 60;
	/**
	 * A card scan is about 750 x 1050 pixels; a print-quality one about 2500 x 3500. Anything far past that is no card art,
	 * and a tiny file can declare a huge size that stalls whoever opens it.
	 */
	static final int MAX_SIDE = 8000;
	static final long MAX_PIXELS = 25_000_000L;
	private static final Logger log = LoggerFactory.getLogger(ArtUploads.class);

	/** An image that passed the checks. */
	public record Upload(byte[] data, String contentType, int width, int height) {
	}

	/** How many images of one kind the player has, how many they may keep, and what to call them ("custom arts"). */
	public record Quota(IntSupplier have, int max, String plural) {
	}

	/** Writes the row for a checked image. inDatabase false: leave data empty and mark it stored in the bucket. Returns its id. */
	@FunctionalInterface
	public interface Row {
		UUID insert(Upload image, boolean inDatabase);
	}

	private final JdbcClient jdbc;
	private final ArtStorage storage;
	private final AdminAccess admins;
	private final TransactionTemplate transaction;
	/** All of one player's images together, so many large files cannot fill the database. Zero: no limit per player. */
	private final long maxPerUserBytes;
	/** All images on the site. Uploads pause when it is reached, so a wave of sign-ups cannot fill the disk. */
	private final long maxSiteBytes;

	public ArtUploads(JdbcClient jdbc, ArtStorage storage, AdminAccess admins, PlatformTransactionManager transactions,
			@Value("${eregion.art.per-user-mb:100}") long perUserMb, @Value("${eregion.art.site-mb:20480}") long siteMb) {
		this.jdbc = jdbc;
		this.storage = storage;
		this.admins = admins;
		this.transaction = new TransactionTemplate(transactions);
		this.maxPerUserBytes = perUserMb * 1024 * 1024;
		this.maxSiteBytes = siteMb * 1024 * 1024;
	}

	/**
	 * Checks an upload against every limit and stores it: the row through insert, the bytes in it or in the bucket. When
	 * the bucket refuses the bytes, delete removes the row again, so no row points at an image that never arrived.
	 */
	public UUID store(UUID userId, MultipartFile file, Quota quota, Row insert, Consumer<UUID> delete) throws IOException {
		if (file == null || file.isEmpty()) {
			throw ApiException.badRequest("Choose an image file");
		}
		if (file.getSize() > MAX_BYTES) {
			throw ApiException.badRequest("Images can be at most 10 MB");
		}
		byte[] data = file.getBytes();
		String type = ImageSniffer.contentType(data).orElseThrow(() -> ApiException.badRequest("Only PNG, JPEG and WebP images are accepted"));
		int[] size = ImageSniffer.dimensions(data, type).orElseThrow(() -> ApiException.badRequest("That image could not be read. Save it again as PNG, JPEG or WebP"));
		if (size[0] < 1 || size[1] < 1 || size[0] > MAX_SIDE || size[1] > MAX_SIDE || (long) size[0] * size[1] > MAX_PIXELS) {
			throw ApiException.badRequest("Images can be at most " + MAX_SIDE + " pixels on a side and 25 megapixels. This one is " + size[0] + " x " + size[1]);
		}
		boolean admin = admins.isAdmin(userId);
		Upload image = new Upload(data, type, size[0], size[1]);
		UUID id = transaction.execute(status -> {
			AdvisoryLock.holdForTransaction(jdbc, "art-upload", userId);
			if (!admin && quota.have().getAsInt() >= quota.max()) {
				throw ApiException.conflict("You can keep up to " + quota.max() + " " + quota.plural() + ". Delete some first");
			}
			if (!admin && maxPerUserBytes > 0 && userBytes(userId) + data.length > maxPerUserBytes) {
				throw ApiException.conflict("Your images take up the " + maxPerUserBytes / (1024 * 1024) + " MB you can use. Delete some first");
			}
			long site = siteBytes();
			if (site + data.length > maxSiteBytes) {
				log.warn("Image upload refused: the site holds {} MB of images, the limit is {} MB", site / (1024 * 1024), maxSiteBytes / (1024 * 1024));
				throw ApiException.unavailable("Art uploads are paused while we make room. Try again in a few days");
			}
			if (site + data.length > maxSiteBytes * 8 / 10) {
				log.warn("Uploaded images are at {} MB of the {} MB the site allows", (site + data.length) / (1024 * 1024), maxSiteBytes / (1024 * 1024));
			}
			return insert.insert(image, !storage.usesBucket());
		});
		if (storage.usesBucket()) {
			try {
				storage.putInBucket(id, data, type);
			}
			catch (RuntimeException ex) {
				// The row must not point at bytes that never arrived.
				delete.accept(id);
				log.warn("Could not store image {} in the bucket", id, ex);
				throw ApiException.unavailable("Could not store the image right now. Try again in a moment");
			}
		}
		return id;
	}

	/** The bytes of a stored image, from wherever they are. */
	public byte[] read(UUID id, String storedIn, byte[] inRow) {
		return storage.read(id, storedIn, inRow);
	}

	/** A label as given, tidied: spaces collapsed, at most 60 characters, and the fallback when nothing is left. */
	public static String cleanLabel(String label, String fallback) {
		String cleaned = label == null ? "" : label.trim().replaceAll("\\s+", " ");
		if (cleaned.isEmpty()) {
			return fallback;
		}
		return cleaned.length() > MAX_LABEL ? cleaned.substring(0, MAX_LABEL) : cleaned;
	}

	/** Every image one player uploaded, of every kind. */
	long userBytes(UUID userId) {
		return ArtStorage.TABLES.stream()
				.mapToLong(table -> jdbc.sql("SELECT COALESCE(SUM(size_bytes), 0) FROM " + table + " WHERE user_id = :user").param("user", userId)
						.query(Long.class).single())
				.sum();
	}

	/** Every image on the site, for the site-wide budget. */
	public long siteBytes() {
		return siteBytes(jdbc);
	}

	public static long siteBytes(JdbcClient jdbc) {
		return ArtStorage.TABLES.stream()
				.mapToLong(table -> jdbc.sql("SELECT COALESCE(SUM(size_bytes), 0) FROM " + table).query(Long.class).single())
				.sum();
	}
}
