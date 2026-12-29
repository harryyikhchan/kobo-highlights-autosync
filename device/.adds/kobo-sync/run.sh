#!/bin/sh
# v2 run.sh: same as v1 plus an atomic lock so the manual NickelMenu
# tap and the autosync plugin can never run the sync at the same time.
DIR=/mnt/onboard/.adds/kobo-sync
LOG="$DIR/sync.log"
LOCK="$DIR/.sync-lock"

# mkdir is atomic on POSIX filesystems. A lock older than 10 minutes is
# stale (sync retries cap at 90s + upload time) and is broken.
if ! mkdir "$LOCK" 2>/dev/null; then
  if [ -n "$(find "$LOCK" -maxdepth 0 -mmin +10 2>/dev/null)" ]; then
    rmdir "$LOCK" 2>/dev/null
    mkdir "$LOCK" 2>/dev/null || exit 0
  else
    echo "--- $(date '+%Y-%m-%d %H:%M:%S') sync skipped (already running)" >> "$LOG"
    exit 0
  fi
fi
trap 'rmdir "$LOCK" 2>/dev/null' EXIT INT TERM

{
  echo "--- $(date '+%Y-%m-%d %H:%M:%S') sync start"
  "$DIR/kobo-sync" --config "$DIR/config.json" --retry-seconds 90
  echo "exit=$? $(date '+%Y-%m-%d %H:%M:%S')"
} >> "$LOG" 2>&1
# Keep log small.
tail -n 100 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
