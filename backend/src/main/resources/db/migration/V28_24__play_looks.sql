-- How a player's side of the play table looks: their own images of two kinds, a sleeve (the back of their cards,
-- 5:7 portrait) and a playmat (12:7 landscape). Stored like custom card art: in the row, or in the bucket with
-- stored_in = 's3' and no data, and they count toward the same budgets.
CREATE TABLE play_looks (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    kind         TEXT NOT NULL CHECK (kind IN ('sleeve', 'playmat')),
    label        TEXT NOT NULL,
    content_type TEXT NOT NULL,
    data         BYTEA,
    size_bytes   INT  NOT NULL,
    stored_in    TEXT NOT NULL DEFAULT 'database' CHECK (stored_in IN ('database', 's3')),
    width        INT  NOT NULL,
    height       INT  NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX play_looks_user_idx ON play_looks (user_id, created_at);

-- A look in the bucket outlives its row when the row goes by cascade (a deleted account), as custom art does.
CREATE TRIGGER play_looks_bucket_garbage AFTER DELETE ON play_looks
    FOR EACH ROW EXECUTE FUNCTION note_bucket_art_deleted();

-- A deck may choose one of each. Deleting the image puts the deck back on the player's default.
ALTER TABLE decks ADD COLUMN sleeve_id UUID REFERENCES play_looks (id) ON DELETE SET NULL;
ALTER TABLE decks ADD COLUMN playmat_id UUID REFERENCES play_looks (id) ON DELETE SET NULL;
CREATE INDEX decks_sleeve_idx ON decks (sleeve_id) WHERE sleeve_id IS NOT NULL;
CREATE INDEX decks_playmat_idx ON decks (playmat_id) WHERE playmat_id IS NOT NULL;

-- The player's default of each, for decks that chose none. Deleting the image leaves no default.
CREATE TABLE play_look_defaults (
    user_id    UUID PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    sleeve_id  UUID REFERENCES play_looks (id) ON DELETE SET NULL,
    playmat_id UUID REFERENCES play_looks (id) ON DELETE SET NULL
);
CREATE INDEX play_look_defaults_sleeve_idx ON play_look_defaults (sleeve_id) WHERE sleeve_id IS NOT NULL;
CREATE INDEX play_look_defaults_playmat_idx ON play_look_defaults (playmat_id) WHERE playmat_id IS NOT NULL;
