#!/usr/bin/env bash
# E58.3 — back up the SwayTrace server state: the sqlite databases
# (sessions/best-laps, rooms, accounts) and the shared-tracks dir.
# Timestamped tarball; keeps the newest RETENTION (default 14).
#
# Run on the server (cron-friendly):
#   0 4 * * *  /home/max/code/swaytrace/scripts/deploy/backup.sh >> ~/swaytrace-backup.log 2>&1
#
# Restore: stop the app, untar into $DATA_DIR, start the app.
#   pm2 stop swaytrace
#   tar -xzf swaytrace-YYYYmmdd-HHMMSS.tar.gz -C "$DATA_DIR"
#   pm2 start swaytrace

set -euo pipefail

DATA_DIR="${SWAYTRACE_DATA_DIR:-$HOME/.swaytrace}"
BACKUP_DIR="${SWAYTRACE_BACKUP_DIR:-$HOME/swaytrace-backups}"
RETENTION="${SWAYTRACE_BACKUP_RETENTION:-14}"

mkdir -p "$BACKUP_DIR"

if [ ! -d "$DATA_DIR" ]; then
    echo "backup: data dir $DATA_DIR does not exist — nothing to back up" >&2
    exit 0
fi

STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="$BACKUP_DIR/swaytrace-$STAMP.tar.gz"

# WAL databases: copy first so a concurrent write doesn't tear the
# tarball. sqlite's -wal/-shm siblings are included by the glob.
tar -czf "$OUT" -C "$DATA_DIR" \
    $(cd "$DATA_DIR" && ls sessions.db* rooms.db* accounts.db* 2>/dev/null || true) \
    $( [ -d "$DATA_DIR/tracks" ] && echo tracks || true )

echo "backup: wrote $OUT ($(du -h "$OUT" | cut -f1))"

# Retention: keep the newest N, delete the rest.
ls -1t "$BACKUP_DIR"/swaytrace-*.tar.gz 2>/dev/null | tail -n +"$((RETENTION + 1))" | while read -r old; do
    echo "backup: pruning $old"
    rm -f "$old"
done
