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
        System.out.println("[bridge] card names known to the engine: " + DeckResolver.warmUp());
        BridgeServer server = new BridgeServer(config, new LobbySource.Http(config.apiUrl(), config.bridgeSecret())).start();
        Runtime.getRuntime().addShutdownHook(new Thread(server::stop));
        System.out.println("[bridge] listening on port " + server.port() + " (/ws, /health), engine "
                + config.xmageHost() + ":" + config.xmagePort() + ", API " + config.apiUrl()
                + (config.dev() ? ", DEV MODE (unsigned ?dev= connections accepted)" : ""));
    }
}
