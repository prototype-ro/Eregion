package io.eregion.play.bridge;

import org.apache.log4j.BasicConfigurator;
import org.apache.log4j.Level;
import org.apache.log4j.Logger;

import java.util.Arrays;

/**
 * Starts the bridge. Settings come from environment variables (see README); {@code --dev}
 * also accepts {@code ?dev=<lobby>:<seat>:<name>} connections with decks from local files.
 */
public final class Main {

    private Main() {
    }

    public static void main(String[] args) {
        BasicConfigurator.configure();
        Logger.getRootLogger().setLevel(Level.WARN);

        boolean dev = Arrays.asList(args).contains("--dev");
        Config config = Config.fromEnv(System.getenv(), dev);
        if (!config.dev() && config.ticketSecret().isBlank()) {
            System.err.println("EREGION_PLAY_TICKET_SECRET is not set. Set it (and EREGION_PLAY_BRIDGE_SECRET), or start with --dev.");
            System.exit(2);
        }
        if (!config.dev() && config.bridgeSecret().isBlank()) {
            System.err.println("EREGION_PLAY_BRIDGE_SECRET is not set: the Eregion API will refuse the bridge.");
        }
        if (config.dev() && !config.loopbackOnly()) {
            System.err.println("Dev mode takes unsigned connections, so it only runs bound to this machine. "
                    + "BRIDGE_BIND is " + config.bindHost() + ": unset it (dev mode binds to 127.0.0.1), or drop --dev.");
            System.exit(2);
        }
        if (config.dev()) {
            System.out.println("==========================================================================");
            System.out.println("  DEV MODE: anyone who can reach this port can sit in any seat, unsigned.");
            System.out.println("  Listening on " + config.bindHost() + " only. Never use this for real games.");
            System.out.println("==========================================================================");
        }
        System.out.println("[bridge] card names known to the engine: " + DeckResolver.warmUp());
        System.out.println("[bridge] manual actions: " + (config.manualEngine() ? "on" : "OFF, every table plays strict")
                + " (" + config.manualEngineReason() + ")");
        BridgeServer server = new BridgeServer(config, new LobbySource.Http(config.apiUrl(), config.bridgeSecret())).start();
        Runtime.getRuntime().addShutdownHook(new Thread(server::stop));
        // Behind a tunnel whose address changes: tell the API where browsers reach this bridge (nothing when unset).
        AddressAnnouncer announcer = config.dev() ? null : AddressAnnouncer.from(config);
        if (announcer != null) {
            announcer.start();
        }
        System.out.println("[bridge] listening on port " + server.port() + " (/ws, /health), engine "
                + config.xmageHost() + ":" + config.xmagePort() + ", API " + config.apiUrl()
                + (config.dev() ? ", DEV MODE (unsigned ?dev= connections accepted)" : ""));
    }
}
