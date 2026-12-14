package io.eregion.play;

import java.security.SecureRandom;

/**
 * The code in a lobby's invite link: 8 characters from 57 that cannot be mistaken for each other (no 0, O, 1, I or l),
 * about 46 bits, drawn from a secure random source. Knowing the code is what lets someone in, so it must not be guessable.
 */
final class InviteCode {

	static final int LENGTH = 8;
	private static final String ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
	private static final SecureRandom RANDOM = new SecureRandom();

	private InviteCode() {
	}

	static String next() {
		StringBuilder code = new StringBuilder(LENGTH);
		for (int i = 0; i < LENGTH; i++) {
			code.append(ALPHABET.charAt(RANDOM.nextInt(ALPHABET.length())));
		}
		return code.toString();
	}

	/** Whether this could be a code at all, so a malformed one is turned away without asking the database. */
	static boolean wellFormed(String code) {
		if (code == null || code.length() != LENGTH) {
			return false;
		}
		for (int i = 0; i < LENGTH; i++) {
			if (ALPHABET.indexOf(code.charAt(i)) < 0) {
				return false;
			}
		}
		return true;
	}
}
