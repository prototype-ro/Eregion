-- Where browsers reach the play bridge. The bridge runs on the owner's PC behind a tunnel whose public address can
-- change on every restart, so the bridge announces it (PUT /api/play/bridge/address) on start and every few minutes,
-- and the API hands it out with each ticket. One row at most; announced_at says how fresh it is.
CREATE TABLE play_bridge_address (
    id           SMALLINT    PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    url          TEXT        NOT NULL,
    announced_at TIMESTAMPTZ NOT NULL
);
