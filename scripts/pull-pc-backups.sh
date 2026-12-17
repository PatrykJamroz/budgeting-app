#!/usr/bin/env bash
# Copy the budgeting app's database backups from the home PC to this Mac.
#
# The PC makes one backup a night (cron runs `manage.py backup_db`, see
# RUNBOOK.md) and keeps 30 days. This script copies new ones to
# ~/.budgeting-app/pc-backups/, keeps 90 days here, checks that the newest
# copy is intact, and shows a macOS notification when something is wrong:
# the PC is unreachable, the newest backup is older than 2 days, or it fails
# the SQLite integrity check.
#
# Run by launchd every morning (scripts/com.pj.budgeting-pull-backups.plist,
# installed with scripts/install-pull-backups-agent.sh). Safe to run by hand.
set -uo pipefail

DEST="$HOME/.budgeting-app/pc-backups"
HOSTS=("${BUDGET_PC:-192.168.1.106}" "pj-nucboxg5.local")
KEEP_DAYS=90
MAX_AGE_HOURS=48
SSH="ssh -o BatchMode=yes -o ConnectTimeout=10"

log() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*"; }
alert() {
    log "WARNING: $*"
    osascript -e "display notification \"$*\" with title \"Budgeting backup\"" 2>/dev/null || true
}

mkdir -p "$DEST"
chmod 700 "$DEST"

copied=0
for host in "${HOSTS[@]}"; do
    if rsync -a -e "$SSH" "$host:.budgeting-app/backups/db-*.sqlite3" "$DEST/"; then
        log "copied backups from $host"
        copied=1
        break
    fi
done
[ "$copied" = 1 ] || alert "Could not reach the home PC to copy backups."

latest=$(ls -t "$DEST"/db-*.sqlite3 2>/dev/null | head -1)
if [ -z "$latest" ]; then
    alert "No backups found in $DEST."
    exit 1
fi

age_hours=$(( ($(date +%s) - $(stat -f %m "$latest")) / 3600 ))
if [ "$age_hours" -gt "$MAX_AGE_HOURS" ]; then
    alert "Newest backup is ${age_hours} hours old: $(basename "$latest")."
fi

check=$(sqlite3 "$latest" "PRAGMA integrity_check;" 2>&1)
if [ "$check" != "ok" ]; then
    alert "Newest backup failed its integrity check: $(basename "$latest")."
    exit 1
fi
log "newest backup ok: $(basename "$latest"), ${age_hours}h old"

find "$DEST" -name 'db-*.sqlite3' -mtime +"$KEEP_DAYS" -print -delete
