-- Eregion Play lobbies. A host opens a lobby, friends join by its invite code, each takes a seat with one of their own
-- decks and says ready, and the host starts the game on a rules engine that runs elsewhere (the bridge). The lobby only
-- records who sits where with which deck, and which engine room the game went to.
CREATE TABLE play_lobbies (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    -- The secret in the invite link, /play/l/{code}.
    code        TEXT        NOT NULL UNIQUE,
    name        TEXT        NOT NULL,
    format      TEXT        NOT NULL,
    max_seats   SMALLINT    NOT NULL,
    status      TEXT        NOT NULL DEFAULT 'open',
    host_id     UUID        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- Goes up on every change, so a browser polling the lobby can tell nothing moved.
    version     INT         NOT NULL DEFAULT 1,
    -- Where the game runs once started. Opaque here: the engine adapter knows what they mean.
    game_engine TEXT,
    game_room   TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    started_at  TIMESTAMPTZ,
    closed_at   TIMESTAMPTZ,
    CONSTRAINT play_lobbies_format_chk CHECK (format IN ('commander', 'freeform')),
    CONSTRAINT play_lobbies_seats_chk CHECK (max_seats BETWEEN 2 AND 8),
    CONSTRAINT play_lobbies_status_chk CHECK (status IN ('open', 'started', 'closed'))
);
-- The job that closes idle lobbies looks only at the ones still open or playing.
CREATE INDEX play_lobbies_live_idx ON play_lobbies (updated_at) WHERE status IN ('open', 'started');

-- One row per player at the table. Seat numbers start at 0 and stay put while the player stays; a seat freed by someone
-- leaving goes to the next player who joins.
CREATE TABLE play_seats (
    lobby_id        UUID        NOT NULL REFERENCES play_lobbies (id) ON DELETE CASCADE,
    seat            SMALLINT    NOT NULL,
    user_id         UUID        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    deck_id         UUID        REFERENCES decks (id) ON DELETE SET NULL,
    -- The deck's version the game is played with, fixed when the host starts. Until then the deck's latest version counts.
    deck_version_id UUID        REFERENCES deck_versions (id) ON DELETE SET NULL,
    ready           BOOLEAN     NOT NULL DEFAULT FALSE,
    joined_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (lobby_id, seat),
    CONSTRAINT play_seats_one_per_player UNIQUE (lobby_id, user_id),
    CONSTRAINT play_seats_seat_chk CHECK (seat BETWEEN 0 AND 7)
);
-- A player's lobbies, and the custom art check that asks whether two players share a table.
CREATE INDEX play_seats_user_idx ON play_seats (user_id);

-- Players the host removed. They cannot join that lobby again.
CREATE TABLE play_lobby_kicks (
    lobby_id   UUID        NOT NULL REFERENCES play_lobbies (id) ON DELETE CASCADE,
    user_id    UUID        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (lobby_id, user_id)
);
