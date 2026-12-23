-- Unsaved edits to a deck, kept by autosave until its owner saves a version or discards them. One per player and deck.
-- It never touches the version history: base_version only says which version the edits started from (NULL: the deck had
-- none yet), and is a number, not a link, so a draft outlives the version it started from.
CREATE TABLE deck_drafts (
    deck_id      UUID        NOT NULL REFERENCES decks (id) ON DELETE CASCADE,
    user_id      UUID        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    base_version INT,
    lines        JSONB       NOT NULL,
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (deck_id, user_id)
);
CREATE INDEX deck_drafts_user_idx ON deck_drafts (user_id);
