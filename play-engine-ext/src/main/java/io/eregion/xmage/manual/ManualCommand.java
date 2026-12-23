package io.eregion.xmage.manual;

import java.io.Serializable;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

/**
 * One manual action as it travels from the Eregion bridge to the engine, and the engine's reply.
 *
 * Wire form (one line, values URL-encoded): {@code eregion-manual:1;id=m7;kind=move;object=<uuid>;to=hand}.
 * The reply goes back to the acting player as a personal message:
 * {@code eregion-manual-reply:1;id=m7;ok=false;message=That card is no longer there.}
 * The bridge holds its own copy of this format (io.eregion.play.bridge.ManualWire); the two must agree.
 */
public final class ManualCommand implements Serializable {

    public static final String PREFIX = "eregion-manual:1;";
    public static final String REPLY_PREFIX = "eregion-manual-reply:1;";
    /** The answer that wakes the player's priority wait without doing anything there. */
    public static final String WAKE = "eregion-manual-wake";
    private static final int MAX_LENGTH = 2000;

    private final String id;
    private final String kind;
    private final LinkedHashMap<String, String> args;

    private ManualCommand(String id, String kind, LinkedHashMap<String, String> args) {
        this.id = id;
        this.kind = kind;
        this.args = args;
    }

    public static boolean isCommand(String raw) {
        return raw != null && raw.startsWith(PREFIX);
    }

    public static ManualCommand parse(String raw) {
        if (!isCommand(raw) || raw.length() > MAX_LENGTH) {
            throw new IllegalArgumentException("not a manual command");
        }
        LinkedHashMap<String, String> map = new LinkedHashMap<>();
        for (String part : raw.substring(PREFIX.length()).split(";")) {
            if (part.isEmpty()) {
                continue;
            }
            int eq = part.indexOf('=');
            if (eq <= 0) {
                throw new IllegalArgumentException("bad part: " + part);
            }
            map.put(part.substring(0, eq), URLDecoder.decode(part.substring(eq + 1), StandardCharsets.UTF_8));
        }
        String id = map.remove("id");
        String kind = map.remove("kind");
        if (id == null || id.isEmpty() || kind == null || kind.isEmpty()) {
            throw new IllegalArgumentException("id and kind are needed");
        }
        return new ManualCommand(id, kind, map);
    }

    /** Marks where the engine's own log lines for one action begin and end (the bridge hides what is between). */
    public static final String LOG_PREFIX = "eregion-manual-log:1;";

    public static String logMark(String id, boolean begin) {
        return LOG_PREFIX + (begin ? "begin=" : "end=") + enc(id);
    }

    public static String reply(String id, boolean ok, String message) {
        StringBuilder sb = new StringBuilder(REPLY_PREFIX);
        sb.append("id=").append(enc(id)).append(";ok=").append(ok);
        if (message != null) {
            sb.append(";message=").append(enc(message));
        }
        return sb.toString();
    }

    private static String enc(String s) {
        return URLEncoder.encode(s, StandardCharsets.UTF_8);
    }

    public String id() {
        return id;
    }

    public String kind() {
        return kind;
    }

    public String get(String key) {
        return args.get(key);
    }

    public Map<String, String> args() {
        return java.util.Collections.unmodifiableMap(args);
    }

    public UUID uuid(String key) {
        String v = args.get(key);
        if (v == null || v.isEmpty()) {
            return null;
        }
        try {
            return UUID.fromString(v);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    public boolean bool(String key) {
        return "true".equalsIgnoreCase(args.get(key));
    }

    /** The integer under {@code key}, or {@code fallback} when it is missing or not a number. */
    public int integer(String key, int fallback) {
        String v = args.get(key);
        if (v == null) {
            return fallback;
        }
        try {
            return Integer.parseInt(v.trim());
        } catch (NumberFormatException e) {
            return fallback;
        }
    }

    @Override
    public String toString() {
        return "manual " + id + " " + kind + " " + args;
    }
}
