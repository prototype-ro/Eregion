-- Who sat where when a game started. The table's seats change after the start: a player who leaves loses their seat,
-- and with it their deck in the export, the sharing of their art and their tickets. The game the engine runs keeps
-- every seat it started with, so the end of a game is checked against this list. A deleted account leaves its seat
-- here without a player.
CREATE TABLE play_game_seats (
    lobby_id UUID     NOT NULL REFERENCES play_lobbies (id) ON DELETE CASCADE,
    seat     SMALLINT NOT NULL CHECK (seat BETWEEN 0 AND 7),
    user_id  UUID REFERENCES users (id) ON DELETE SET NULL,
    PRIMARY KEY (lobby_id, seat)
);
CREATE INDEX play_game_seats_user_idx ON play_game_seats (user_id) WHERE user_id IS NOT NULL;

-- Games already started: the seats still at the table are the best record there is.
INSERT INTO play_game_seats (lobby_id, seat, user_id)
SELECT s.lobby_id, s.seat, s.user_id
  FROM play_seats s JOIN play_lobbies l ON l.id = s.lobby_id
 WHERE l.started_at IS NOT NULL;
