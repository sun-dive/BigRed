# nft.sale curator

Builds nft.sale's catalogue from the chain. The site's cold wallet is the registry: whatever it holds is listed. The
curator only reads the chain, through the BananaBlocks and WhatsOnChain APIs and Phar Lap 2's one queue, and needs
only the site's public key.

Each run writes into the web root: `listings.json`, `props.json`, `covers/`, `clips/`, `props/`, the short links
`r/`, the pages `nft/` and `tag/`, `sitemap.xml` and `robots.txt`.

What it read from confirmed transactions it keeps in its own folder, `STORE_DIR`, outside the web root, and never
reads again. A transaction still waiting for a block is read again next run.

## Build

```
cd BigRed/curator
npm ci          # once: installs esbuild
npm test
./build.sh      # writes dist/server-curate.mjs
```

Phar Lap 2's folder sits beside BigRed's; the curator is built on its code. The bundle's first line names the commits
it was built from.

## On the server

1. cPanel, **Setup Node.js App**: an app whose root is `curator`.
2. Upload `dist/server-curate.mjs` and `run.sh` to `~/nft.sale/cgi-bin/`.
3. cPanel, **Cron Jobs**, every 15 minutes:
   ```
   /bin/bash "$HOME/nft.sale/cgi-bin/run.sh" >> "$HOME/nft.sale/cgi-bin/curate.log" 2>&1
   ```
4. The cron's next run is the first. It reads every collection once and takes a few minutes; later runs read only
   what can change. Read the end of `curate.log` (File Manager opens it).

The settings are in `run.sh`: the site's public key, its referral code, pruning, the hidden collections and
`STORE_DIR`. The site's own files still deploy through `.cpanel.yml`; the catalogue files are the cron's.

## Adding an NFT

Mint it, publish its note, then onboard a copy to the site wallet. It is listed by the next run, without waiting for
a block.
