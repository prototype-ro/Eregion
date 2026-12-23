package io.eregion.play.bridge;

import java.util.ArrayDeque;
import java.util.Deque;
import java.util.HashMap;
import java.util.Map;

/**
 * Sockets that have not shown a good ticket yet, per address. The ticket is checked as a socket opens, so such a
 * socket is one whose ticket (or page origin) was refused and that is still open for the moment it takes to tell it
 * why. One address may hold {@code maxOpen} of those (BRIDGE_MAX_PENDING_PER_IP), and may be refused
 * {@code maxRefusals} times in {@code windowMs}; past either it is told {@code too_many_connections} instead of
 * having its ticket looked at, and past three times {@code maxOpen} its sockets are cut without a word.
 *
 * A socket that passed the ticket check is no longer counted here: players of one household share an address.
 */
final class ConnectGate {

    enum Verdict { ALLOW, REFUSE, CUT }

    static final int CLOSE_CODE = 4431;
    static final String ERROR = "too_many_connections";
    static final int MAX_REFUSALS = 30;
    static final long WINDOW_MS = 60_000;

    private final int maxOpen;
    private final int maxRefusals;
    private final long windowMs;
    private final Map<String, Integer> open = new HashMap<>();
    private final Map<String, Deque<Long>> refusals = new HashMap<>();

    ConnectGate(int maxOpen) {
        this(maxOpen, MAX_REFUSALS, WINDOW_MS);
    }

    ConnectGate(int maxOpen, int maxRefusals, long windowMs) {
        this.maxOpen = maxOpen;
        this.maxRefusals = maxRefusals;
        this.windowMs = windowMs;
    }

    /**
     * A socket opened. ALLOW and REFUSE count it until {@link #passed} or {@link #closed}; CUT does not (the caller
     * disconnects it at once and calls neither).
     */
    synchronized Verdict opened(String ip, long nowMs) {
        if (maxOpen <= 0) {
            return Verdict.ALLOW;
        }
        int now = open.getOrDefault(ip, 0);
        if (now >= maxOpen * 3) {
            return Verdict.CUT;
        }
        open.put(ip, now + 1);
        Deque<Long> times = refusals.get(ip);
        if (times != null) {
            while (!times.isEmpty() && nowMs - times.peekFirst() >= windowMs) {
                times.removeFirst();
            }
            if (times.isEmpty()) {
                refusals.remove(ip);
            }
        }
        boolean tooMany = now >= maxOpen || (times != null && times.size() >= maxRefusals);
        return tooMany ? Verdict.REFUSE : Verdict.ALLOW;
    }

    /** The socket's ticket was good: it is a player's connection now. */
    synchronized void passed(String ip) {
        release(ip);
    }

    /** The socket's ticket or origin was refused; it stays counted until it closes. */
    synchronized void refused(String ip, long nowMs) {
        if (maxOpen > 0) {
            refusals.computeIfAbsent(ip, k -> new ArrayDeque<>()).addLast(nowMs);
        }
    }

    /** A socket that never passed closed. */
    synchronized void closed(String ip) {
        release(ip);
    }

    private void release(String ip) {
        Integer n = open.get(ip);
        if (n == null) {
            return;
        }
        if (n <= 1) {
            open.remove(ip);
        } else {
            open.put(ip, n - 1);
        }
    }

    synchronized int open(String ip) {
        return open.getOrDefault(ip, 0);
    }

    /**
     * The address a connection comes from. Behind the tunnel every socket's peer is the tunnel itself, so when the
     * peer is on this machine or a private network the address the tunnel reports is used (CF-Connecting-IP, else
     * the first of X-Forwarded-For). A peer from anywhere else is taken as it is: its headers are its own claim.
     */
    static String clientIp(String peer, String cfConnectingIp, String forwardedFor) {
        String p = peer == null ? "" : peer.trim();
        if (!p.isEmpty() && isLocal(p)) {
            if (cfConnectingIp != null && !cfConnectingIp.isBlank()) {
                return cut(cfConnectingIp.trim());
            }
            if (forwardedFor != null && !forwardedFor.isBlank()) {
                return cut(forwardedFor.split(",")[0].trim());
            }
        }
        return p.isEmpty() ? "unknown" : p;
    }

    private static String cut(String s) {
        return s.length() > 64 ? s.substring(0, 64) : s;
    }

    static boolean isLocal(String ip) {
        if (ip.equals("::1") || ip.equals("0:0:0:0:0:0:0:1") || ip.startsWith("127.") || ip.startsWith("10.")
                || ip.startsWith("192.168.") || ip.startsWith("169.254.")) {
            return true;
        }
        String lower = ip.toLowerCase(java.util.Locale.ROOT);
        if (lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("fe80:")) {
            return lower.contains(":");
        }
        if (ip.startsWith("172.")) {
            String[] parts = ip.split("\\.");
            try {
                int second = Integer.parseInt(parts[1]);
                return second >= 16 && second <= 31;
            } catch (RuntimeException e) {
                return false;
            }
        }
        return false;
    }
}
