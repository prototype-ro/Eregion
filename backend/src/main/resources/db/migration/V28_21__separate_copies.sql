-- A deck can hold the same card as separate entries, each with its own art: Nazgul #1 with one art, Nazgul #2 with another.
-- An entry is a card, a board and a copy number. Copies with the same art stay one entry with a quantity.
-- Every line saved so far is copy 1, so nothing already saved changes.
ALTER TABLE deck_version_cards ADD COLUMN copy SMALLINT NOT NULL DEFAULT 1;
ALTER TABLE deck_version_cards ADD CONSTRAINT dvc_copy_chk CHECK (copy BETWEEN 1 AND 99);
ALTER TABLE deck_version_cards DROP CONSTRAINT deck_version_cards_pkey;
ALTER TABLE deck_version_cards ADD PRIMARY KEY (version_id, card_id, board, copy);

-- Each copy has its own proxy thread: its own concept, prompts and notes. The threads kept so far belong to copy 1.
ALTER TABLE proxy_treatments ADD COLUMN copy SMALLINT NOT NULL DEFAULT 1;
ALTER TABLE proxy_treatments DROP CONSTRAINT proxy_treatments_one_per_card;
ALTER TABLE proxy_treatments ADD CONSTRAINT proxy_treatments_one_per_copy UNIQUE (deck_id, card_id, copy);

ALTER TABLE proxy_card_notes ADD COLUMN copy SMALLINT NOT NULL DEFAULT 1;
DROP INDEX proxy_card_notes_card_idx;
CREATE INDEX proxy_card_notes_card_idx ON proxy_card_notes (deck_id, card_id, copy, created_at);
