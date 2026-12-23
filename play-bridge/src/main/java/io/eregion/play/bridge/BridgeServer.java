package io.eregion.play.bridge;

import com.google.gson.JsonObject;
import io.javalin.Javalin;
import io.javalin.websocket.WsContext;

import java.net.InetSocketAddress;
import java.net.Socket;
import java.time.Duration;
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

    private record Bound(Room room, Room.Client client, InboundLimit limit) {
    }

    /** How many games in all and per user, and how many unproven sockets per address (see RoomCaps, ConnectGate). */
    private final RoomCaps caps;
    private final ConnectGate gate;
    /** Sockets that have not passed the ticket check: session id to the address they are counted under. */
    private final Map<String, String> unproven = new ConcurrentHashMap<>();
    /** The lobbies whose game began on this bridge: their room is never opened a second time (see LostGames). */
    private final LostGames lostGames = new LostGames();

    /** Page origins that may open a game connection: BRIDGE_ALLOWED_ORIGIN plus the site's tunnel address. */
    private final SiteOrigin origins;

    public BridgeServer(Config config, LobbySource source) {
        this(config, source, SiteOrigin.from(config));
    }

    public BridgeServer(Config config, LobbySource source, SiteOrigin origins) {
        this.config = config;
        this.source = source;
        this.origins = origins;
        this.caps = new RoomCaps(config.maxRooms(), config.maxRoomsPerUser());
        this.gate = new ConnectGate(config.maxPendingPerIp());
    }

    public BridgeServer start() {
        origins.start();
        app = Javalin.create(cfg -> {
            cfg.showJavalinBanner = false;
            cfg.jetty.modifyWebSocketServletFactory(f -> {
                f.setIdleTimeout(Duration.ofMinutes(10));
                f.setMaxTextMessageSize(64 * 1024);
            });
        });
        app.get("/health", ctx -> {
            boolean engine = engineReachable();
            JsonObject h = Health.body(engine, config.dev(), rooms.size(), config.xmageHost() + ":" + config.xmagePort());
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
                if (b == null) {
                    return;
                }
                // Counted here, on the socket's thread: a frame over the limit never becomes a task of the room.
                switch (b.limit().take(System.currentTimeMillis())) {
                    case TAKE -> b.room().message(b.client(), ctx.message(), b.limit()::done);
                    case DROP -> { }
                    case CLOSE -> {
                        System.out.println("[bridge] a connection to room " + b.room().code() + " kept sending past its limit: closed");
                        JsonObject e = new JsonObject();
                        e.addProperty("t", "error");
                        e.addProperty("code", InboundLimit.CLOSE_REASON);
                        e.addProperty("message", "Too many messages from this table. The connection was closed.");
                        b.client().send(e.toString());
                        b.client().close(InboundLimit.CLOSE_CODE, InboundLimit.CLOSE_REASON);
                    }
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
        String ip = unproven.remove(sessionId);
        if (ip != null) {
            gate.closed(ip);
        }
        Bound b = bySession.remove(sessionId);
        if (b != null) {
            b.room().detach(b.client());
        }
    }

    private static String peer(WsContext ctx) {
        try {
            if (ctx.session.getRemoteAddress() instanceof InetSocketAddress a) {
                return a.getAddress() == null ? a.getHostString() : a.getAddress().getHostAddress();
            }
        } catch (RuntimeException e) {
            // no address to be had
        }
        return "";
    }

    private void connect(WsContext ctx) {
        // Before anything is looked at: how many sockets this address has open without a good ticket.
        String ip = ConnectGate.clientIp(peer(ctx), ctx.header("CF-Connecting-IP"), ctx.header("X-Forwarded-For"));
        long opened = System.currentTimeMillis();
        switch (gate.opened(ip, opened)) {
            case CUT -> {
                try {
                    ctx.session.disconnect();
                } catch (RuntimeException e) {
                    // already closed
                }
                return;
            }
            case REFUSE -> {
                unproven.put(ctx.sessionId(), ip);
                refuse(ctx, ConnectGate.CLOSE_CODE, ConnectGate.ERROR, "Too many connections from your address. Wait a minute and try again.");
                return;
            }
            case ALLOW -> unproven.put(ctx.sessionId(), ip);
        }
        if (!origins.allows(ctx.header("Origin"))) {
            gate.refused(ip, opened);
            refuse(ctx, 4403, "origin_refused", "This page may not open a game connection.");
            return;
        }
        String lobby;
        int seat;
        String name;
        String userId;
        boolean dev;
        boolean watch = false;                                   // social: a spectator, no seat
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
                watch = t.watch();
                dev = false;
            } catch (Tickets.Rejected e) {
                gate.refused(ip, opened);
                refuse(ctx, 4401, "ticket_refused", "The ticket was refused: " + e.getMessage() + ".");
                return;
            }
        } else if (config.dev() && devParam != null) {
            String[] parts = devParam.split(":", 3);
            try {
                lobby = "dev-" + parts[0];
                watch = "watch".equals(parts[1]);                 // social: ?dev=<lobby>:watch:<name>
                seat = watch ? -1 : Integer.parseInt(parts[1]);
                name = parts.length > 2 ? parts[2] : watch ? "Spectator" : "Player " + (seat + 1);
                String hint = ctx.queryParam("seats");
                if (hint != null) {
                    seatsHint = Math.max(2, Math.min(11, Integer.parseInt(hint)));
                }
            } catch (RuntimeException e) {
                gate.refused(ip, opened);
                refuse(ctx, 4401, "ticket_refused", "Use ?dev=<lobby>:<seat>:<name>.");
                return;
            }
            userId = null;
            dev = true;
        } else {
            gate.refused(ip, opened);
            refuse(ctx, 4401, "ticket_refused", "A ticket is needed.");
            return;
        }
        // The ticket is good: this is a player's (or a spectator's) connection and no longer counted against the address.
        unproven.remove(ctx.sessionId());
        gate.passed(ip);
        if (!watch) {
            // How many games the bridge takes, and how many one user may be in (a refusal the table can show).
            java.util.Set<String> active = new java.util.HashSet<>();
            rooms.forEach((roomCode, r) -> {
                if (r.stage() == Room.Stage.STARTING || r.stage() == Room.Stage.RUNNING) {
                    active.add(roomCode);
                }
            });
            switch (caps.admit(userId, lobby, active, rooms.containsKey(lobby))) {
                case FULL -> {
                    refuse(ctx, RoomCaps.FULL_CODE, RoomCaps.FULL_ERROR, "The game server is full right now. Try again in a little while.");
                    return;
                }
                case USER_LIMIT -> {
                    refuse(ctx, RoomCaps.USER_LIMIT_CODE, RoomCaps.USER_LIMIT_ERROR,
                            "You are already in " + config.maxRoomsPerUser() + " games on this server. Finish or leave one first.");
                    return;
                }
                case OPEN -> { }
            }
        }

        ctx.enableAutomaticPings(20, TimeUnit.SECONDS);
        // Everything to this browser goes through its own queue (Outbox): the room's thread never waits for a socket,
        // so a browser that reads slowly or not at all holds up only itself.
        Outbox outbox = new Outbox(new Outbox.Sink() {
            @Override
            public void send(String json) {
                if (ctx.session.isOpen()) {
                    ctx.send(json);         // blocks while the browser does not read; on the writer's thread only
                }
            }

            @Override
            public void close(int code, String reason) {
                try {
                    ctx.closeSession(code, reason);
                } finally {
                    cutLater(ctx);
                }
            }
        }, WRITERS);
        Room.Client client = new Room.Client() {
            @Override
            public void send(String json) {
                outbox.send(json);
            }

            @Override
            public void close(int code, String reason) {
                outbox.close(code, reason);
                // The close waits behind what was queued before it; behind a browser that reads nothing it would
                // wait for good.
                cutLater(ctx);
            }
        };
        if (watch) {
            // social: a spectator never starts a game; it watches one that runs on this bridge.
            Room running = rooms.get(lobby);
            if (running == null) {
                refuse(ctx, 4404, "not_running", "This game is not running on the game server right now.");
                return;
            }
            bySession.put(ctx.sessionId(), new Bound(running, client,
                    new InboundLimit(InboundLimit.Budget.SPECTATOR, System.currentTimeMillis())));
            running.watch(userId, name, client);
            return;
        }
        int hint = seatsHint;
        LobbySource from = dev ? new LobbySource.Dev(config.devDecks()) : source;
        Room room = rooms.computeIfAbsent(lobby, code -> {
            Room r = new Room(code, config, from, closed -> {
                rooms.remove(code, closed);
                caps.closed(code);
            }, lostGames);
            r.start(hint);
            return r;
        });
        bySession.put(ctx.sessionId(), new Bound(room, client, new InboundLimit(InboundLimit.Budget.SEAT, System.currentTimeMillis())));
        room.attach(seat, userId, name, dev, client);
    }

    /**
     * Refuses a connection with the error JSON and a 44xx close. Both are sent a moment after the connect has
     * completed: sent from inside it they arrive in the same packet as the handshake answer, and a client may drop
     * them (Node's WebSocket did: it reported 1006 and no message), so the page could only say "cannot be reached".
     */
    private void refuse(WsContext ctx, int code, String errorCode, String message) {
        JsonObject e = new JsonObject();
        e.addProperty("t", "error");
        e.addProperty("code", errorCode);
        e.addProperty("message", message);
        REFUSALS.schedule(() -> {
            try {
                if (ctx.session.isOpen()) {
                    ctx.send(e.toString());
                }
            } catch (RuntimeException ex) {
                // already closed
            }
        }, REFUSE_DELAY_MS, TimeUnit.MILLISECONDS);
        REFUSALS.schedule(() -> {
            try {
                if (ctx.session.isOpen()) {
                    ctx.closeSession(code, errorCode);
                }
            } catch (RuntimeException ex) {
                // already closed
            }
        }, REFUSE_DELAY_MS * 4, TimeUnit.MILLISECONDS);
    }

    /** Cuts a connection that is still there a while after its close was asked for (the browser reads nothing). */
    private static void cutLater(WsContext ctx) {
        REFUSALS.schedule(() -> {
            try {
                if (ctx.session.isOpen()) {
                    ctx.session.disconnect();
                }
            } catch (RuntimeException e) {
                // already closed
            }
        }, CLOSE_GRACE_MS, TimeUnit.MILLISECONDS);
    }

    static final long REFUSE_DELAY_MS = 100;
    /** How long a close may wait behind unsent frames before the connection is cut. */
    static final long CLOSE_GRACE_MS = 10_000;
    /** The threads that write to browsers, one task per browser with something to send (see Outbox). */
    private static final java.util.concurrent.Executor WRITERS = java.util.concurrent.Executors.newThreadPerTaskExecutor(
            Thread.ofVirtual().name("bridge-writer-", 0).factory());
    private static final java.util.concurrent.ScheduledExecutorService REFUSALS =
            java.util.concurrent.Executors.newSingleThreadScheduledExecutor(r -> {
                Thread t = new Thread(r, "bridge-refusals");
                t.setDaemon(true);
                return t;
            });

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
