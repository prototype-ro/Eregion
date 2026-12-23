package io.eregion.play.bridge;

import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * The text form of a manual action between the bridge and the engine extension (play-engine-ext, class
 * io.eregion.xmage.manual.ManualCommand, which holds the same format): {@code eregion-manual:1;id=m7;kind=move;...},
 * values URL-encoded. The engine answers the acting player with a personal message
 * {@code eregion-manual-reply:1;id=m7;ok=false;message=...}.
 */
final class ManualWire {

    static final String PREFIX = "eregion-manual:1;";
    static final String REPLY_PREFIX = "eregion-manual-reply:1;";
    /** {@code eregion-manual-log:1;begin=m7} / {@code end=m7}: where the engine's own log lines for an action lie. */
    static final String LOG_PREFIX = "eregion-manual-log:1;";

    private ManualWire() {
    }

    record Reply(String id, boolean ok, String message) {
    }

    record Mark(String id, boolean begin) {
    }

    /** A begin or end mark inside a game log line, or null when the line is not one. */
    static Mark mark(String line) {
        if (line == null) {
            return null;
        }
        int at = line.indexOf(LOG_PREFIX);
        if (at < 0) {
            return null;
        }
        String rest = line.substring(at + LOG_PREFIX.length()).trim();
        boolean begin = rest.startsWith("begin=");
        if (!begin && !rest.startsWith("end=")) {
            return null;
        }
        String id = rest.substring(rest.indexOf('=') + 1);
        int end = 0;
        while (end < id.length() && "<\" \n".indexOf(id.charAt(end)) < 0) {
            end++;
        }
        return new Mark(URLDecoder.decode(id.substring(0, end), StandardCharsets.UTF_8), begin);
    }

    static String command(String id, String kind, Map<String, String> args) {
        StringBuilder sb = new StringBuilder(PREFIX);
        sb.append("id=").append(enc(id)).append(";kind=").append(enc(kind));
        for (Map.Entry<String, String> e : args.entrySet()) {
            if (e.getValue() != null) {
                sb.append(';').append(e.getKey()).append('=').append(enc(e.getValue()));
            }
        }
        return sb.toString();
    }

    /** The engine's reply inside a message, or null when the message is not one. */
    static Reply reply(String message) {
        if (message == null) {
            return null;
        }
        int at = message.indexOf(REPLY_PREFIX);
        if (at < 0) {
            return null;
        }
        Map<String, String> map = new LinkedHashMap<>();
        String rest = message.substring(at + REPLY_PREFIX.length()).trim();
        for (String part : rest.split(";")) {
            int eq = part.indexOf('=');
            if (eq > 0) {
                String raw = part.substring(eq + 1);
                // XMage may wrap the message in markup: the reply ends at the first character no encoder writes.
                int end = 0;
                while (end < raw.length() && "<\" \n".indexOf(raw.charAt(end)) < 0) {
                    end++;
                }
                map.put(part.substring(0, eq), URLDecoder.decode(raw.substring(0, end), StandardCharsets.UTF_8));
            }
        }
        if (!map.containsKey("id")) {
            return null;
        }
        return new Reply(map.get("id"), "true".equals(map.get("ok")), map.get("message"));
    }

    private static String enc(String s) {
        return URLEncoder.encode(s, StandardCharsets.UTF_8);
    }
}
