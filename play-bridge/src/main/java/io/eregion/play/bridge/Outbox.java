package io.eregion.play.bridge;

import java.util.ArrayDeque;
import java.util.concurrent.Executor;
import java.util.concurrent.RejectedExecutionException;

/**
 * What is on its way to one browser. The room's thread only puts frames here and goes on; a writer on the executor
 * takes them out one at a time and does the socket write, which may block for as long as that browser does not read.
 * So one slow or frozen browser holds up its own frames and nobody else's.
 *
 * Order: frames are written in the order they were given, and none is dropped, with one exception: a `state` frame
 * that has not been written yet is replaced, where it stands, by a newer `state` (a state is a whole snapshot, so the
 * older one says nothing the newer does not). Prompts, log lines, errors and everything else always go out. Replacing
 * in place keeps "state before the prompt" true for a browser that has just attached.
 *
 * A queue that only grows (more than {@link #MAX_QUEUED} frames waiting) ends the connection instead: the browser
 * comes back with hello, state and the open prompt, which is what it needs.
 */
final class Outbox {

    /** The socket. {@code send} may block; both may throw. */
    interface Sink {
        void send(String json);

        void close(int code, String reason);
    }

    /** Frames that may wait for one browser before its connection is given up. */
    static final int MAX_QUEUED = 2000;
    /** The close code for that: 1013, "try again later". */
    static final int TOO_SLOW = 1013;

    private static final class Frame {
        String json;
        final int closeCode;
        final String closeReason;

        Frame(String json) {
            this.json = json;
            this.closeCode = 0;
            this.closeReason = null;
        }

        Frame(int closeCode, String closeReason) {
            this.closeCode = closeCode;
            this.closeReason = closeReason;
        }
    }

    private final Sink sink;
    private final Executor executor;
    private final ArrayDeque<Frame> queue = new ArrayDeque<>();
    /** The state frame still in the queue, if any. */
    private Frame unsentState;
    private boolean draining;
    /** A close was asked for, or the queue overflowed: nothing more is taken. */
    private boolean closed;

    Outbox(Sink sink, Executor executor) {
        this.sink = sink;
        this.executor = executor;
    }

    /** True for a `state` message as the bridge writes them (Room.sendState, Social.stateMessage). */
    static boolean isState(String json) {
        return json.startsWith("{\"t\":\"state\"");
    }

    /** Queues a frame; never blocks, never writes on the caller's thread. */
    void send(String json) {
        boolean overflow = false;
        synchronized (this) {
            if (closed) {
                return;
            }
            if (isState(json) && unsentState != null) {
                unsentState.json = json;
                return;
            }
            Frame f = new Frame(json);
            queue.add(f);
            if (isState(json)) {
                unsentState = f;
            }
            if (queue.size() > MAX_QUEUED) {
                closed = true;
                queue.clear();
                unsentState = null;
                overflow = true;
            }
        }
        if (overflow) {
            // Not through the queue: its writer is the one that is stuck.
            run(() -> {
                try {
                    sink.close(TOO_SLOW, "too slow");
                } catch (RuntimeException e) {
                    // already closed
                }
            });
            return;
        }
        wake();
    }

    /** Closes the connection after everything queued so far; frames given later are not sent. */
    void close(int code, String reason) {
        synchronized (this) {
            if (closed) {
                return;
            }
            closed = true;
            queue.add(new Frame(code, reason));
        }
        wake();
    }

    /** Frames waiting to be written. */
    synchronized int queued() {
        return queue.size();
    }

    private void wake() {
        synchronized (this) {
            if (draining || queue.isEmpty()) {
                return;
            }
            draining = true;
        }
        if (!run(this::drain)) {
            synchronized (this) {
                draining = false;
            }
        }
    }

    private boolean run(Runnable task) {
        try {
            executor.execute(task);
            return true;
        } catch (RejectedExecutionException e) {
            return false;       // the bridge is shutting down
        }
    }

    private void drain() {
        for (;;) {
            Frame f;
            synchronized (this) {
                f = queue.poll();
                if (f == null) {
                    draining = false;
                    return;
                }
                if (f == unsentState) {
                    unsentState = null;
                }
            }
            try {
                if (f.json != null) {
                    sink.send(f.json);
                } else {
                    sink.close(f.closeCode, f.closeReason);
                }
            } catch (RuntimeException e) {
                // a closed socket: the close event follows and the room lets this client go
            }
        }
    }
}
