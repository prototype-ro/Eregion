package io.eregion.xmage.manual;

import mage.MageInt;
import mage.constants.CardType;
import mage.constants.SubType;
import mage.game.permanent.token.TokenImpl;

import java.util.Locale;

/**
 * A token made by hand at the table: a name, and optionally power and toughness, colours (WUBRG letters) and a type
 * line such as "Artifact Creature - Golem". Without power and toughness and without types it is a colourless artifact
 * named as given (a marker). Words of the type line that XMage does not know are left out.
 */
public final class ManualToken extends TokenImpl {

    private ManualToken(String name, String description) {
        super(name, description);
    }

    private ManualToken(final ManualToken token) {
        super(token);
    }

    @Override
    public ManualToken copy() {
        return new ManualToken(this);
    }

    static ManualToken of(String name, String power, String toughness, String colors, String types) throws ManualActions.Refused {
        Integer p = number(power);
        Integer t = number(toughness);
        if ((p == null) != (t == null)) {
            throw new ManualActions.Refused("Give both power and toughness, or neither.");
        }
        ManualToken token = new ManualToken(name, (p == null ? "" : p + "/" + t + " ") + name + " token made by hand");
        if (colors != null) {
            for (char ch : colors.toUpperCase(Locale.ROOT).toCharArray()) {
                switch (ch) {
                    case 'W' -> token.color.setWhite(true);
                    case 'U' -> token.color.setBlue(true);
                    case 'B' -> token.color.setBlack(true);
                    case 'R' -> token.color.setRed(true);
                    case 'G' -> token.color.setGreen(true);
                    default -> { }
                }
            }
        }
        if (types != null && !types.isBlank()) {
            boolean subtypes = false;
            for (String word : types.replace('—', '-').split("\\s+")) {
                if (word.equals("-")) {
                    subtypes = true;
                    continue;
                }
                if (!subtypes) {
                    CardType type = cardType(word);
                    if (type != null && !token.cardType.contains(type)) {
                        token.cardType.add(type);
                    }
                } else {
                    SubType sub = SubType.fromString(word);
                    if (sub != null) {
                        token.subtype.add(sub);
                    }
                }
            }
        }
        if (p != null) {
            if (!token.cardType.contains(CardType.CREATURE)) {
                token.cardType.add(CardType.CREATURE);
            }
            token.power = new MageInt(p);
            token.toughness = new MageInt(t);
        }
        if (token.cardType.isEmpty()) {
            token.cardType.add(CardType.ARTIFACT);
        }
        return token;
    }

    private static CardType cardType(String word) {
        for (CardType type : CardType.values()) {
            if (type.toString().equalsIgnoreCase(word)) {
                return type;
            }
        }
        return null;
    }

    private static Integer number(String raw) throws ManualActions.Refused {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            int n = Integer.parseInt(raw.trim());
            if (n < 0 || n > ManualActions.MAX_DELTA) {
                throw new ManualActions.Refused("Power and toughness go from 0 to " + ManualActions.MAX_DELTA + ".");
            }
            return n;
        } catch (NumberFormatException e) {
            throw new ManualActions.Refused("Power and toughness are numbers.");
        }
    }
}
