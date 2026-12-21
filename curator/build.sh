#!/usr/bin/env bash
# Big Red — © 2026 sun-dive — Licensed under the Business Source License 1.1 (see LICENSE).
# Bundles the curator and the Phar Lap 2 code it imports into the one file the server runs: dist/server-curate.mjs.
# Phar Lap 2's folder sits beside BigRed's. The bundle's first line names the commits it was built from.
set -euo pipefail
cd "$(dirname "$0")"
PL2=../../PharLap2
[ -d "$PL2/src" ] || { echo "Phar Lap 2 is not beside BigRed ($PL2)"; exit 1; }
[ -x node_modules/.bin/esbuild ] || { echo "Run npm ci here first: it installs esbuild"; exit 1; }
at() { echo "$(git -C "$1" rev-parse --short HEAD)$([ -z "$(git -C "$1" status --porcelain -- "${@:2}")" ] || echo '+changes')"; }
BIGRED_AT=$(at .. curator)
PL2_AT=$(at "$PL2" src impl vendor)
mkdir -p dist
node_modules/.bin/esbuild curate.mjs --bundle --platform=node --format=esm --target=node24 \
  --banner:js="// nft.sale curator, built from BigRed $BIGRED_AT and PharLap2 $PL2_AT" \
  --outfile=dist/server-curate.mjs --log-level=warning
echo "✔ dist/server-curate.mjs ($(du -h dist/server-curate.mjs | cut -f1)) from BigRed $BIGRED_AT and PharLap2 $PL2_AT"
