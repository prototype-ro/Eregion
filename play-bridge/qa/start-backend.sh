#!/bin/sh
# QA only: starts the Eregion backend jar against a throwaway database for end-to-end play tests.
# Needs: QA_SECRETS (file exporting EREGION_PLAY_TICKET_SECRET, EREGION_PLAY_BRIDGE_SECRET, EREGION_JWT_SECRET),
#        QA_DB_PORT (throwaway postgres on 127.0.0.1), QA_DB_PASSWORD, QA_API_PORT, QA_LOG.
# Scryfall sync jobs, price refresh and Spellbook are switched off; rate limits are raised, not removed.
set -eu
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT/backend"
set -a
. ../.env
. "$QA_SECRETS"
set +a
export EREGION_DB_URL="jdbc:postgresql://127.0.0.1:${QA_DB_PORT}/eregion"
export EREGION_DB_USER=eregion
export EREGION_DB_PASSWORD="$QA_DB_PASSWORD"
export EREGION_RATE_REGISTER=500 EREGION_RATE_PLAY=2000 EREGION_RATE_PLAY_MISS=200 EREGION_RATE_UPLOAD=200 EREGION_RATE_SAVE=200
exec java -jar target/eregion-api-0.0.1-SNAPSHOT.jar \
  --server.port="$QA_API_PORT" \
  --eregion.functional-tags.enabled=false \
  --eregion.bracket-flags.enabled=false \
  --eregion.bulk-catalog.enabled=false \
  --eregion.prices.initial-delay-ms=999999999 \
  --eregion.spellbook.enabled=false \
  > "$QA_LOG" 2>&1
