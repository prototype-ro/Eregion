package io.eregion.play.bridge;

import com.google.gson.JsonObject;
import io.javalin.Javalin;
import io.javalin.websocket.WsContext;

import java.net.InetSocketAddress;
import java.net.Socket;
import java.time.Duration;
import java.util.Arrays;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;

/** The WebSocket endpoint (/ws) and /health. One browser connection is one seat of one room. */
public final class BridgeServer {

    private final Config config;
    private final LobbySource source;
    private final Map<String, Room> rooms = new ConcurrentHashMap<>();
    private final Map<String, Bound> bySession = new ConcurrentHashMap<>();
    /** Tickets already used (jti to expiry, epoch seconds): a ticket opens one connection. */
    private final Map<String, Long> usedTickets = new ConcurrentHashMap<>();
    private Javalin app;
    private volatile long engineCheckedAt;
    private volatile boolean engineUp;

    private record Bound(Room room, Room.Client client) {
    }

    public BridgeServer(Config config, LobbySource source) {
        this.config = config;
        this.source = source;
    }

    public BridgeServer start() {
        app = Javalin.create(cfg -> {
            cfg.showJavalinBanner = false;
            cfg.jetty.modifyWebSocketServletFactory(f -> {
                f.setIdleTimeout(Duration.ofMinutes(10));
                f.setMaxTextMessageSize(64 * 1024);
            });
        });
        app.get("/health", ctx -> {
            JsonObject h = new JsonObject();
            boolean engine = engineReachable();
            h.addProperty("status", engine ? "ok" : "engine_unreachable");
            h.addProperty("protocol", 1);
            h.addProperty("rooms", rooms.size());
            h.addProperty("engine", config.xmageHost() + ":" + config.xmagePort());
            h.addProperty("engineReachable", engine);
            h.addProperty("dev", config.dev());
            ctx.status(engine ? 200 : 503).contentType("application/json").result(h.toString());
        });
        if (config.dev()) {
            app.get("/debug/rooms", ctx -> {
                com.google.gson.JsonArray all = new com.google.gson.JsonArray();
                rooms.values().forEach(r -> all.add(r.describe()));
                ctx.contentType("application/json").result(all.toString());
            });
            // Cuts one seat's engine connection, to try the reconnect: /debug/drop?room=dev-x&seat=0
            app.get("/debug/drop", ctx -> {
                Room r = rooms.get(String.valueOf(ctx.queryParam("room")));
                if (r == null) {
                    ctx.status(404).result("no such room");
                    return;
                }
                r.debugDropEngine(Integer.parseInt(String.valueOf(ctx.queryParam("seat"))));
                ctx.result("dropped");
            });
        }
        app.ws("/ws", ws -> {
            ws.onConnect(this::connect);
            ws.onMessage(ctx -> {
                Bound b = bySession.get(ctx.sessionId());
                if (b != null) {
                    b.room().message(b.client(), ctx.message());
                }
            });
            ws.onClose(ctx -> gone(ctx.sessionId()));
            ws.onError(ctx -> gone(ctx.sessionId()));
        });
        app.start(config.bindHost(), config.port());
        return this;
    }

    public void stop() {
        rooms.values().forEach(Room::close);
        if (app != null) {
            app.stop();
        }
    }

    public int port() {
        return app.port();
    }

    private void gone(String sessionId) {
        Bound b = bySession.remove(sessionId);
        if (b != null) {
            b.room().detach(b.client());
        }
    }

    private void connect(WsContext ctx) {
        if (!config.allowedOrigin().isBlank()) {
            String origin = ctx.header("Origin");
            boolean ok = origin != null && Arrays.stream(config.allowedOrigin().split(","))
                    .map(String::trim).anyMatch(origin::equals);
            if (!ok) {
                refuse(ctx, 4403, "origin_refused", "This page may not open a game connection.");
                return;
            }
        }
        String lobby;
        int seat;
        String name;
        String userId;
        boolean dev;
        int seatsHint = 2;
        String ticket = ctx.queryParam("ticket");
        String devParam = ctx.queryParam("dev");
        if (ticket != null) {
            try {
                long now = System.currentTimeMillis() / 1000;
                Tickets.Ticket t = Tickets.verify(ticket, config.ticketSecret(), now);
                usedTickets.values().removeIf(exp -> exp < now);
                if (usedTickets.putIfAbsent(t.jti(), t.exp()) != null) {
                    throw new Tickets.Rejected("already used");
                }
                lobby = t.lobby();
                seat = t.seat();
                name = t.name();
                userId = t.userId();
                dev = false;
            } catch (Tickets.Rejected e) {
                refuse(ctx, 4401, "ticket_refused", "The ticket was refused: " + e.getMessage() + ".");
                return;
            }
        } else if (config.dev() && devParam != null) {
            String[] parts = devParam.split(":", 3);
            try {
                lobby = "dev-" + parts[0];
                seat = Integer.parseInt(parts[1]);
                name = parts.length > 2 ? parts[2] : "Player " + (seat + 1);
                String hint = ctx.queryParam("seats");
                if (hint != null) {
                    seatsHint = Math.max(2, Math.min(11, Integer.parseInt(hint)));
                }
            } catch (RuntimeException e) {
                refuse(ctx, 4401, "ticket_refused", "Use ?dev=<lobby>:<seat>:<name>.");
                return;
            }
            userId = null;
            dev = true;
        } else {
            refuse(ctx, 4401, "ticket_refused", "A ticket is needed.");
            return;
        }

        ctx.enableAutomaticPings(20, TimeUnit.SECONDS);
        Room.Client client = new Room.Client() {
            @Override
            public void send(String json) {
                try {
                    if (ctx.session.isOpen()) {
                        ctx.send(json);
                    }
                } catch (RuntimeException e) {
                    // the close event follows
                }
            }

            @Override
            public void close(int code, String reason) {
                try {
                    ctx.closeSession(code, reason);
                } catch (RuntimeException e) {
                    // already closed
                }
            }
        };
        int hint = seatsHint;
        LobbySource from = dev ? new LobbySource.Dev(config.devDecks()) : source;
        Room room = rooms.computeIfAbsent(lobby, code -> {
            Room r = new Room(code, config, from, closed -> rooms.remove(code, closed));
            r.start(hint);
            return r;
        });
        bySession.put(ctx.sessionId(), new Bound(room, client));
        room.attach(seat, userId, name, dev, client);
    }

    private void refuse(WsContext ctx, int code, String errorCode, String message) {
        JsonObject e = new JsonObject();
        e.addProperty("t", "error");
        e.addProperty("code", errorCode);
        e.addProperty("message", message);
        try {
            ctx.send(e.toString());
            ctx.closeSession(code, errorCode);
        } catch (RuntimeException ex) {
            // already closed
        }
    }

    /** Whether the engine's port answers; asked at most once every few seconds, however often /health is called. */
    private boolean engineReachable() {
        long now = System.currentTimeMillis();
        if (now - engineCheckedAt < 5_000) {
            return engineUp;
        }
        synchronized (this) {
            if (System.currentTimeMillis() - engineCheckedAt < 5_000) {
                return engineUp;
            }
            boolean up;
            try (Socket s = new Socket()) {
                s.connect(new InetSocketAddress(config.xmageHost(), config.xmagePort()), 800);
                up = true;
            } catch (Exception e) {
                up = false;
            }
            engineUp = up;
            engineCheckedAt = System.currentTimeMillis();
            return up;
        }
    }
}
