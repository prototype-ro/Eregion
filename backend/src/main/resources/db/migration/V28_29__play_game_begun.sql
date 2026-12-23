-- When the play bridge said the lobby's game had begun. The bridge keeps rooms in memory, and reads this after a
-- restart so that it does not deal a second game for the same lobby.
ALTER TABLE play_lobbies ADD COLUMN game_begun_at TIMESTAMPTZ;
