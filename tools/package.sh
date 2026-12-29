#!/bin/sh
# Build dist/kobo-highlights-autosync-device.zip with a copy-to-Kobo layout:
#   COPY-TO-KOBO-ROOT/.adds/...   -> merge into Kobo root (adds kobo-sync + nm item)
#   COPY-TO-KOBO-ROOT/.kobo/Kobo.tgz -> autosync plugin installer (reboot installs)
# NickelMenu is NOT bundled: download its Qt6-fork Kobo.tgz separately
# (firmware-matched, MIT-licensed, from its own releases page).
set -eu
cd "$(dirname "$0")/.."
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/COPY-TO-KOBO-ROOT/.kobo"
cp -R device/.adds "$STAGE/COPY-TO-KOBO-ROOT/.adds"
cp device/Kobo.tgz "$STAGE/COPY-TO-KOBO-ROOT/.kobo/Kobo.tgz"
cat > "$STAGE/START-HERE.txt" <<'EOF'
1. Put your generated config.json into COPY-TO-KOBO-ROOT/.adds/kobo-sync/
   (generator: https://harryyikhchan.github.io/kobo-highlights-autosync/)
2. Connect the Kobo by USB. Copy the CONTENTS of COPY-TO-KOBO-ROOT
   (.adds and .kobo folders) to the root of the Kobo, choosing Merge.
3. Also install NickelMenu (Qt6 fork) Kobo.tgz into .kobo/ if you have
   not already — see README step 4. It is a different file with the
   same name; install it in a separate pass with a reboot between.
4. Eject and let the Kobo reboot.
EOF
mkdir -p dist
rm -f dist/kobo-highlights-autosync-device.zip
(cd "$STAGE" && zip -qr "$OLDPWD/dist/kobo-highlights-autosync-device.zip" .)
echo "built dist/kobo-highlights-autosync-device.zip"
