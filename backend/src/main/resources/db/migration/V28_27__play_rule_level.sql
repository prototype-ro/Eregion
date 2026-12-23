-- How far players at a table may act by hand (move a card, counters, life, tokens...), chosen by the host:
-- strict (the rules engine only), relaxed (allowed; the players whose things it touches are asked first) or free.
-- Tables made before this column existed keep playing as they did: strict. New tables get relaxed from the API.
ALTER TABLE play_lobbies
    ADD COLUMN rule_level TEXT NOT NULL DEFAULT 'strict'
        CHECK (rule_level IN ('strict', 'relaxed', 'free'));
