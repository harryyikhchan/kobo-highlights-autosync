#!/bin/sh
# Build kobo-sync for Kobo Clara BW (linux/arm, GOARM=7, static, no cgo).
set -eu
cd "$(dirname "$0")"
go mod tidy
CGO_ENABLED=0 go build -trimpath -o kobo-sync-host .
mkdir -p ../../device/.adds/kobo-sync
CGO_ENABLED=0 GOOS=linux GOARCH=arm GOARM=7 go build -trimpath -ldflags='-s -w' -o ../../device/.adds/kobo-sync/kobo-sync .
ls -lh kobo-sync-host ../../device/.adds/kobo-sync/kobo-sync
