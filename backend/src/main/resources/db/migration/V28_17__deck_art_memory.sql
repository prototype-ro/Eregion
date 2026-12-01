-- Deck art memory: what the player has settled about a deck's proxy art, sent with every generation for that deck.
-- art_rules: the deck's standing rules for prompts (free text, one rule per line).
-- confirmed_at: the player approved the card's current generation; set to null whenever the current generation changes.
-- proxy_lessons: one-line lessons from earlier renders (what went wrong and the fix that worked).
ALTER TABLE decks
    ADD COLUMN art_rules TEXT;

ALTER TABLE proxy_treatments
    ADD COLUMN confirmed_at TIMESTAMPTZ;

CREATE TABLE proxy_lessons (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    deck_id    UUID        NOT NULL REFERENCES decks (id) ON DELETE CASCADE,
    lesson     TEXT        NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX proxy_lessons_deck_idx ON proxy_lessons (deck_id, created_at);
