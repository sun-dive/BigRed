#!/bin/bash
# Big Red — © 2026 sun-dive — Licensed under the Business Source License 1.1 (see LICENSE).
# nft.sale's curation run, called by cron from cgi-bin beside server-curate.mjs. It finds the cPanel Node.js App's node
# (app root: curator); set NODE to its full path if there are several apps and it picks the wrong one.
NODE="$(ls "$HOME"/nodevenv/curator/*/bin/node 2>/dev/null | head -n1)"
[ -x "$NODE" ] || NODE="$(ls "$HOME"/nodevenv/*/*/bin/node 2>/dev/null | head -n1)"
if [ ! -x "$NODE" ]; then echo "ERROR: no Node binary under ~/nodevenv: create a Node.js App (root: curator) first."; exit 1; fi

cd "$(dirname "$0")"
export BIGRED_DIR="${BIGRED_DIR:-$(cd .. && pwd)}"      # the web root, the folder above cgi-bin
export STORE_DIR="${STORE_DIR:-$HOME/nft.sale-curator}"  # what it has read from the chain, outside the web root
export SITE_PUBKEY="0225223658d4a5f9f24c4d14985c448ba94dc1cadec9b22448b9c2f7db141d97b8"
export AFF_CODE="efe9f9694b4f"                            # the site's SimpleSwap referral code
export CURATE_PRUNE=1                                     # the catalogue lists only what the site wallet holds

# Collections kept on chain but not shown in the catalogue.
HIDE=(
  606c7b2943e80e25a8b26f8871cb0a83b0da5d6cd6ea60ecccc72e799692399d  # PharLap Smart NFTs app: an app zip in the back-cover slot
  cb35dc62017a17e56f8e2fe5206b1179801054a6f19d9e5590e5334327715860  # Phar Lap app as on June 30 2026: its twin, with no front image
  925b76109c68d5670dda0aff592b6270039c557e9350b9f195c845fc8067ba51  # Smart NFT V2 test-01
  0f8d45def474654b43410b121a6d7d8c79d955ca722278e5c04dd5157082ba0b  # PharLap bonded-burn covenant test-01
  00ed34bb441fbd06aeea88275e75ad02cb319788e4b44e6dec7154547cf09560  # an early mockup tee test
  0ccb2164e2d22cc06f4d1fcaef4e42d30e5a9539a043b9bd63436e37e2f0f719  # Wardenclyffe tee, flat: re-minted with its contour as 758c7a31
  71d70ea4b1cb83ec79808d61475dce5a4b5257dc58e52608695bc14a072f48d0  # ngFredoka v1: no licence, a doubled note
  6268111908184527710824d40599e1b4e0ee6620b3c435a5f3573af4ee32d41e  # ngFredoka v2: a still cover
  67507d5d144fa192522aaa15e031de9b7b5eb5c99617fdd6cd1f219ee475c225  # ngPlayfair v1: a gzipped woff2; v2 is 8c60ea93
  5d4642f5ac70e9db5a6f707166232e4912b764940763ad619caf33f2adb2edbb  # ngFredoka v3: its content slot holds the cover; v4 is 22a72050
)
export CURATE_HIDE="$(IFS=,; echo "${HIDE[*]}")"

echo "--- $(date -u)  node=$NODE  out=$BIGRED_DIR  store=$STORE_DIR"
"$NODE" server-curate.mjs
