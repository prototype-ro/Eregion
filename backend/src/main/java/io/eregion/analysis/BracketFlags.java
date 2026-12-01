package io.eregion.analysis;

/** The facts about a card that decide a Commander bracket, kept in {@code card_bracket_flags}. */
public final class BracketFlags {

	public static final String GAME_CHANGER = "game_changer";
	public static final String EXTRA_TURN = "extra_turn";
	public static final String MASS_LAND_DENIAL = "mass_land_denial";
	public static final String FAST_MANA = "fast_mana";

	private BracketFlags() {
	}

	/**
	 * SQL that is true when the card named by {@code nameColumn} is on the Game Changers list the sync reads from
	 * Scryfall, by its whole name or its front face, the same match the bracket check makes. Used to tag cards in lists.
	 */
	public static String gameChangerSql(String nameColumn) {
		return "EXISTS (SELECT 1 FROM bracket_flag_names gc WHERE gc.flag = '" + GAME_CHANGER + "' AND gc.name_norm IN (eregion_norm(" + nameColumn
				+ "), eregion_norm(split_part(" + nameColumn + ", ' // ', 1))))";
	}
}
