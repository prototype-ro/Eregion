package io.eregion.play.bridge;

import com.google.gson.JsonObject;

/**
 * What {@code GET /health} says. Anyone can ask it, so it says only what its readers need: whether the bridge can
 * play ({@code status}, and the HTTP status: 200 or 503) and which protocol it speaks. Where the engine runs, how
 * many games are on and whether this is a development bridge are told only by a development bridge, which listens
 * on this machine alone.
 */
final class Health {

    private Health() {
    }

    static JsonObject body(boolean engineUp, boolean dev, int rooms, String engineAddress) {
        JsonObject h = new JsonObject();
        h.addProperty("status", engineUp ? "ok" : "engine_unreachable");
        h.addProperty("protocol", 1);
        if (dev) {
            h.addProperty("rooms", rooms);
            h.addProperty("engine", engineAddress);
            h.addProperty("engineReachable", engineUp);
            h.addProperty("dev", true);
        }
        return h;
    }
}
