#!/usr/bin/env bash
# Nightly database backup. Run from the repository root, for example from cron:
#   15 3 * * *  cd /srv/eregion && deploy/backup.sh >> /var/log/eregion-backup.log 2>&1
# Keeps BACKUP_DAYS days of dumps in BACKUP_DIR. Copy that directory off the machine too (rclone, restic, a bucket):
# a backup on the same disk as the database is lost with it.
#
# Two sources:
# - the docker compose database on this machine (the default);
# - a hosted database (Supabase), when EREGION_BACKUP_DB_URL is set, for example
#   postgresql://postgres.<ref>:<password>@aws-1-us-east-2.pooler.supabase.com:5432/postgres?sslmode=require
#   Any machine with Docker can run it, such as your own computer. Only the app's tables (schema public) are dumped,
#   not the host's own schemas, so the dump restores into any Postgres. Uploaded art in a bucket is not in the dump.
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/var/backups/eregion}"
BACKUP_DAYS="${BACKUP_DAYS:-14}"
mkdir -p "$BACKUP_DIR"

file="$BACKUP_DIR/eregion-$(date -u +%Y%m%dT%H%M%SZ).dump"
if [ -n "${EREGION_BACKUP_DB_URL:-}" ]; then
	# The address goes in by name (-e without a value), so the password never shows in the process list. The two
	# extensions the migrations create are named, or the search indexes that need them fail on restore; add any
	# extension a new migration creates.
	docker run --rm -e EREGION_BACKUP_DB_URL postgres:17-alpine \
		sh -c 'exec pg_dump "$EREGION_BACKUP_DB_URL" --format=custom --schema=public --extension=pg_trgm --extension=unaccent --no-owner --no-privileges' > "$file.partial"
else
	docker compose exec -T db pg_dump -U eregion -d eregion --format=custom > "$file.partial"
fi
mv "$file.partial" "$file"

# A dump far smaller than the last one usually means something went wrong, not that the data shrank.
size=$(wc -c < "$file")
if [ "$size" -lt 100000 ]; then
	echo "$(date -u) backup $file is only $size bytes, check it" >&2
	exit 1
fi

find "$BACKUP_DIR" -name 'eregion-*.dump' -mtime +"$BACKUP_DAYS" -delete
echo "$(date -u) backup ok: $file ($size bytes)"
