-- How a game ended, as the play bridge reports it when the engine says the game is over. The winners are seat numbers;
-- the seats stay with the closed lobby, so each still names its player (until that player deletes their account).
-- An empty list is a draw. A lobby closed any other way (the host left, or it sat idle) has no result.
ALTER TABLE play_lobbies ADD COLUMN finished_at TIMESTAMPTZ;
ALTER TABLE play_lobbies ADD COLUMN winner_seats SMALLINT[];
ALTER TABLE play_lobbies ADD CONSTRAINT play_lobbies_result_chk
    CHECK ((finished_at IS NULL) = (winner_seats IS NULL) AND (finished_at IS NULL OR status = 'closed'));
