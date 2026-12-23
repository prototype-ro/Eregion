package io.eregion.play.bridge;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Base64;

/**
 * The ticket a signed-in player gets from the Eregion API to open a bridge connection:
 * a compact HS256 JWT with claims sub (user id), lobby (code), seat (number), name,
 * aud "eregion-play-bridge", jti and a short exp; a spectator's ticket has watch: true and seat -1. Anything else is rejected;
 * the server also refuses a jti it has already seen.
 */
public final class Tickets {

    public static final String AUDIENCE = "eregion-play-bridge";

    /** {@code watch}: a spectator's ticket (social): it opens the game to watch, with no seat ({@code seat} is -1). */
    public record Ticket(String userId, String lobby, int seat, String name, String jti, long exp, boolean watch) {
        public Ticket(String userId, String lobby, int seat, String name, String jti, long exp) {
            this(userId, lobby, seat, name, jti, exp, false);
        }
    }

    public static final class Rejected extends Exception {
        public Rejected(String why) {
            super(why);
        }
    }

    private Tickets() {
    }

    public static Ticket verify(String token, String secret, long nowEpochSeconds) throws Rejected {
        if (secret == null || secret.isEmpty()) {
            throw new Rejected("the bridge has no ticket secret");
        }
        if (token == null) {
            throw new Rejected("no ticket");
        }
        String[] parts = token.split("\\.");
        if (parts.length != 3) {
            throw new Rejected("not a ticket");
        }
        JsonObject header;
        JsonObject claims;
        byte[] signature;
        try {
            header = JsonParser.parseString(new String(Base64.getUrlDecoder().decode(parts[0]), StandardCharsets.UTF_8)).getAsJsonObject();
            claims = JsonParser.parseString(new String(Base64.getUrlDecoder().decode(parts[1]), StandardCharsets.UTF_8)).getAsJsonObject();
            signature = Base64.getUrlDecoder().decode(parts[2]);
        } catch (RuntimeException e) {
            throw new Rejected("not a ticket");
        }
        if (!header.has("alg") || !"HS256".equals(header.get("alg").getAsString())) {
            throw new Rejected("wrong algorithm");
        }
        byte[] expected = hmac(secret, parts[0] + "." + parts[1]);
        if (!MessageDigest.isEqual(expected, signature)) {
            throw new Rejected("bad signature");
        }
        try {
            if (!audienceMatches(claims.get("aud"))) {
                throw new Rejected("wrong audience");
            }
            if (!claims.has("exp") || claims.get("exp").getAsLong() <= nowEpochSeconds) {
                throw new Rejected("expired");
            }
            String sub = claims.get("sub").getAsString();
            String lobby = claims.get("lobby").getAsString();
            int seat = claims.get("seat").getAsInt();
            String name = claims.get("name").getAsString();
            String jti = claims.get("jti").getAsString();
            boolean watch = claims.has("watch") && claims.get("watch").isJsonPrimitive() && claims.get("watch").getAsBoolean();
            if (sub.isBlank() || lobby.isBlank() || (watch ? seat != -1 : seat < 0) || jti.isBlank()) {
                throw new Rejected("incomplete");
            }
            return new Ticket(sub, lobby, seat, name, jti, claims.get("exp").getAsLong(), watch);
        } catch (Rejected r) {
            throw r;
        } catch (RuntimeException e) {
            throw new Rejected("incomplete");
        }
    }

    private static boolean audienceMatches(JsonElement aud) {
        if (aud == null) {
            return false;
        }
        if (aud.isJsonArray()) {
            for (JsonElement e : aud.getAsJsonArray()) {
                if (AUDIENCE.equals(e.getAsString())) {
                    return true;
                }
            }
            return false;
        }
        return AUDIENCE.equals(aud.getAsString());
    }

    /** Signs claims the same way the API does; used by tests and by the check script. */
    public static String sign(JsonObject claims, String secret) {
        Base64.Encoder enc = Base64.getUrlEncoder().withoutPadding();
        String head = enc.encodeToString("{\"alg\":\"HS256\",\"typ\":\"JWT\"}".getBytes(StandardCharsets.UTF_8));
        String body = enc.encodeToString(claims.toString().getBytes(StandardCharsets.UTF_8));
        return head + "." + body + "." + enc.encodeToString(hmac(secret, head + "." + body));
    }

    private static byte[] hmac(String secret, String data) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            return mac.doFinal(data.getBytes(StandardCharsets.UTF_8));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }
}
