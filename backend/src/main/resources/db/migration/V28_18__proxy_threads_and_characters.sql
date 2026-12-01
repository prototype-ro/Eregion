-- Interactive proxy building.
-- parts_json: the prompt split into its parts (design, pose, setting, light, palette, camera), so one part can be edited alone.
-- proxy_card_notes: each card's thread in a deck (premise, chosen pitch, refines, rejections with their reason, render feedback),
--   sent with every later request for that card so a regeneration knows what was tried and why it was turned down.
-- proxy_characters: the deck's character library: a locked design per character, reused on any card that shows them.
ALTER TABLE proxy_generations
    ADD COLUMN parts_json TEXT;

CREATE TABLE proxy_card_notes (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    deck_id    UUID        NOT NULL REFERENCES decks (id) ON DELETE CASCADE,
    card_id    UUID        NOT NULL REFERENCES cards (id),
    kind       TEXT        NOT NULL,
    note       TEXT        NOT NULL,
    prompt     TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT proxy_card_notes_kind_chk CHECK (kind IN ('PREMISE', 'PITCH', 'REFINE', 'REJECT', 'RENDER', 'EDIT'))
);
CREATE INDEX proxy_card_notes_card_idx ON proxy_card_notes (deck_id, card_id, created_at);

CREATE TABLE proxy_characters (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    deck_id    UUID        NOT NULL REFERENCES decks (id) ON DELETE CASCADE,
    name       TEXT        NOT NULL,
    race       TEXT,
    design     TEXT        NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX proxy_characters_name_idx ON proxy_characters (deck_id, lower(name));
