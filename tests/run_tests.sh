#!/bin/sh
# Local tests: fixture DB -> dry-run -> dedupe -> changed row reappears.
# No network: --dry-run never POSTs.
set -eu
cd "$(dirname "$0")/.."
BIN=./src/sync/kobo-sync-host
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

python3 tests/make_fixture.py "$TMP/KoboReader.sqlite"
cat > "$TMP/config.json" <<EOF
{"endpoint_url":"REPLACE","upload_secret":"REPLACE",
 "db_path":"$TMP/KoboReader.sqlite","state_path":"$TMP/state.json",
 "device_name":"Test Clara BW"}
EOF

count() { python3 -c "import json,sys; print(len(json.load(sys.stdin)['highlights']))"; }

echo "== 1st dry-run: expect 2 (hidden + empty excluded) =="
N=$($BIN --config "$TMP/config.json" --dry-run 2>/dev/null | count)
echo "got $N"; [ "$N" = 2 ]

echo "== payload content check =="
$BIN --config "$TMP/config.json" --dry-run 2>/dev/null > "$TMP/payload.json"
python3 - <<'PY' "$TMP/payload.json"
import json, sys
p = json.load(open(sys.argv[1]))
assert p["secret"] == "<redacted>", p["secret"]
h = {x["bookmark_id"]: x for x in p["highlights"]}
assert h["bm-1"]["book_title"].startswith("娛樂之死"), h["bm-1"]
assert h["bm-1"]["author"] == "Neil Postman"
assert h["bm-1"]["chapter"] == "第三章"
assert h["bm-1"]["note"] == "這句很重要"
assert h["bm-1"]["dedupe_key"] == "bm-1|2026-12-20T10:00:00"
assert "bm-hidden" not in h and "bm-empty" not in h
print("payload OK")
PY

echo "== simulate sent, 2nd dry-run: expect 0 (dedupe) =="
$BIN --config "$TMP/config.json" --dry-run --mark-sent >/dev/null 2>&1
N=$($BIN --config "$TMP/config.json" --dry-run 2>/dev/null | count)
echo "got $N"; [ "$N" = 0 ]

echo "== edit a note (DateModified changes): expect 1 again =="
sqlite3 "$TMP/KoboReader.sqlite" \
  "UPDATE Bookmark SET Annotation='改過的筆記', DateModified='2026-12-26T12:00:00' WHERE BookmarkID='bm-1';"
N=$($BIN --config "$TMP/config.json" --dry-run 2>/dev/null | count)
echo "got $N"; [ "$N" = 1 ]

echo "ALL TESTS PASSED"
