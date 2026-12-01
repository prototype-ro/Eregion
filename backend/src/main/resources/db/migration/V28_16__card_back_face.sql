-- Whether a card's second face is a picture of its own (transform and modal double-faced cards, like Delver of
-- Secrets), so the site can turn the card over. Split and adventure cards print both halves on one face and stay
-- false. Scryfall keeps the back picture at the front picture's address with /front/ changed to /back/, so a flag is
-- all that has to be stored, and it covers every printing of the card.
ALTER TABLE cards ADD COLUMN has_back_face boolean NOT NULL DEFAULT false;

-- The weekly catalog pass is what marks these. Forget its last run so the next start makes one and marks the cards
-- already in the catalog, instead of waiting up to a week.
DELETE FROM app_sync_state WHERE job = 'bulk-catalog';
