-- When a card's whole list of printings was last fetched from Scryfall, for the printing picker.
-- It used to be read off the newest stored printing, but single printings are stored on their own too: the nightly price
-- refresh stamps the printings decks use, and copying a deck brings its pinned printings. A card with one such printing
-- then looked freshly fetched, and the picker showed that one printing instead of all of them (Island, Swamp, Mountain).
-- Left empty, every card's list is fetched again the next time someone opens its picker.
ALTER TABLE cards ADD COLUMN printings_fetched_at TIMESTAMPTZ;
