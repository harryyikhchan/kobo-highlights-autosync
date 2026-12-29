#!/bin/sh
# Build Kobo.tgz with the public kobuild Qt6 SDK image (same image and
# digest the NickelMenu Qt6 fork pins in its tools/build.sh).
set -eu
cd "$(dirname "$0")"
IMAGE=ghcr.io/nicoverbruggen/kobuild:qt6-v0.5.3@sha256:b939301323e1bed0bf6b0bee43b8791db2efdf01231d4245c1f972d57433644a
ENGINE=${CONTAINER_ENGINE:-docker}
"$ENGINE" run --rm --network none --user "$(id -u):$(id -g)" -e HOME=/tmp \
    -v "$PWD:/src:rw,z" -w /src --entrypoint sh "$IMAGE" -ec '
    export PATH=/tc/arm-kobo-linux-gnueabihf/bin:$PATH
    export PKG_CONFIG_LIBDIR=/tc/arm-kobo-linux-gnueabihf/qt6/lib/pkgconfig
    make clean && make kobo
'
sha256sum Kobo.tgz libkoboautosync.so
tar tzf Kobo.tgz
