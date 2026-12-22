// Big Red — © 2026 sun-dive — Licensed under the Business Source License 1.1 (see LICENSE).
// nft.sale's curator. The site's cold wallet is the registry: every edition it holds is listed, each field from the
// best source there is (the publisher's note carried with the copy, then the listing already in the catalogue, then
// the collection's own metadata). It writes listings.json, covers, preview clips, short links, listing pages and the
// site map into the web root. It reads the chain only through the BananaBlocks and WhatsOnChain APIs, and keeps what
// it read from confirmed transactions in its own folder, so it never reads them again.
//
//   BIGRED_DIR=<web root> STORE_DIR=<its own folder, outside the web root> node curate.mjs [--prune]
//     --prune (or CURATE_PRUNE=1)   drop listings the site wallet no longer holds
//     REFRESH_ONE=<collection id>   re-read one listing's note and preview, patch it, and stop
//     SITE_PUBKEY, AFF_CODE, SITE_URL, CURATE_HIDE (collection ids, comma-separated)
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs'
import {
  scanIncomingEditions, scanMySales, parseTemplateScript, parseStorefrontScript, parseMockupScript, parseFileScript,
  parseCover, parseProp, ratioDims, decompress, resolvePreview, resolveSellerNote, verifyEditionCovenant,
  addressFromPubHex, hash160Bytes, hexBytes, hexOf, LockingScript, ChainHttp, useTransport, queuedFetch, WOC_MAIN,
  FOENXYZ_COLLECTION,
} from './pharlap2.mjs'
import { Store, CuratorProvider, readJson, writeAtomic } from './store.mjs'
import { readLightTx1, contentTypeFromTx1, contentCategory, imgExt } from './tx1.mjs'
import { makeSamples, imageBackend, deriveContourMap, fileImageDims } from './imageSamples.mjs'
import { writeShortLinks, writePages } from './pages.mjs'
import { listEggs } from './eggs.mjs'

const BIGRED = process.env.BIGRED_DIR
const STORE = process.env.STORE_DIR
if (!BIGRED || !STORE) {
  console.error('Set BIGRED_DIR (the web root it writes) and STORE_DIR (its own folder, outside the web root).')
  process.exit(1)
}
const LISTINGS = `${BIGRED}/listings.json`
const prune = process.argv.includes('--prune') || process.env.CURATE_PRUNE === '1'
const SITE_URL = (process.env.SITE_URL ?? 'https://nft.sale').replace(/\/+$/, '')
const SITE_DOMAIN = (() => { try { return new URL(SITE_URL).host } catch { return 'nft.sale' } })()
if (process.env.CURATE_DEBUG !== '1') console.debug = () => {}

// The catalogue already on the site gives each field its fallback; a fresh server starts from an empty one.
let cfg = { listings: [] }
try { cfg = JSON.parse(readFileSync(LISTINGS, 'utf8')) } catch { }
const sitePub = process.env.SITE_PUBKEY ?? cfg.sitePubKey
const affRefCode = process.env.AFF_CODE ?? cfg.affRefCode
if (!sitePub) { console.error('No site pubkey: set SITE_PUBKEY (env) or sitePubKey in listings.json.'); process.exit(1) }
mkdirSync(`${BIGRED}/covers`, { recursive: true })
mkdirSync(`${BIGRED}/clips`, { recursive: true })
mkdirSync(`${BIGRED}/props`, { recursive: true })
const existing = new Map((cfg.listings ?? []).map((l) => [l.collectionId, l]))

const store = new Store(STORE)
process.on('exit', () => store.flush())

// The scan's own state, so each run reads only what is new: the confirmed watermark, the edition scripts found so
// far, the sales counted (by txid, so the overlap below never counts one twice), and each collection's verified
// outpoint. A first run takes over the state today's curator left in the web root.
const STATE_FILE = `${STORE}/state.json`
let scanState = { scanHeight: -1, scripts: {}, salesByCol: {}, saleTxids: [], verified: {}, eggs: { scanHeight: -1, scripts: [], proved: {} } }
scanState = { ...scanState, ...(readJson(STATE_FILE, null) ?? readJson(`${BIGRED}/.curator-state.json`, {})) }
const REORG_BUFFER = 6
const verifiedNow = {}

// Every prop a mockup listing uses (its base image and geometry), written to props.json so the page can offer each
// design on every prop of the same ratio.
const propCache = new Map()
const propsForIndex = new Map()

// refresh.php, which cannot reach the chain from a web request, queues collection ids here; this run re-reads each
// one's note, preview and samples, then clears the queue.
const REFRESH_QUEUE_FILE = `${BIGRED}/cgi-bin/refresh.queue`
const forceRefresh = new Set()
try {
  for (const line of readFileSync(REFRESH_QUEUE_FILE, 'utf8').split(/\r?\n/)) {
    const id = line.trim().toLowerCase()
    if (/^[0-9a-f]{64}$/.test(id)) forceRefresh.add(id)
  }
} catch { }
if (forceRefresh.size) console.log(`Preview refresh queue: ${forceRefresh.size} id(s): ${[...forceRefresh].map((s) => s.slice(0, 12) + '…').join(', ')}`)

// A preview clip is named by its own txid (clips/<id>.<txid8>.<ext>), so a re-published clip gets a new address and no
// browser keeps the old one. Older clips of the same collection are removed.
function savePreviewClip(id, pv) {
  const ext = /mp4|aac|m4a/.test(pv.mimeType) ? 'm4a' : 'mp3'
  const rel = `clips/${id}.${pv.txId.slice(0, 8)}.${ext}`
  if (!existsSync(`${BIGRED}/${rel}`)) {
    writeFileSync(`${BIGRED}/${rel}`, Buffer.from(pv.bytes))
    console.log(`  preview ↓ ${rel} (${pv.bytes.length} B)`)
  }
  for (const f of readdirSync(`${BIGRED}/clips`)) {
    if (f.startsWith(`${id}.`) && f !== `${id}.${pv.txId.slice(0, 8)}.${ext}`) {
      try { unlinkSync(`${BIGRED}/clips/${f}`) } catch { }
    }
  }
  return rel
}

// Collections kept on chain but not shown in the catalogue.
const HIDDEN = new Set([
  ...(Array.isArray(cfg.hidden) ? cfg.hidden : []),
  ...(process.env.CURATE_HIDE ?? '').split(','),
].map((s) => String(s).trim().toLowerCase()).filter(Boolean))

// One queue for every read, counted so each run's log says how many went out (and, with CURATE_DEBUG=1, which).
let requests = 0
const send = globalThis.fetch.bind(globalThis)
const debug = process.env.CURATE_DEBUG === '1'
useTransport(new ChainHttp({
  fetchImpl: (url, init) => { requests++; if (debug) console.log(`  → ${init?.method ?? 'GET'} ${url}`); return send(url, init) },
}))

const addr = addressFromPubHex(sitePub)
const provider = new CuratorProvider(addr, store)
const getTx = (id) => provider.getSourceTransaction(id)
const lockOf = (o) => LockingScript.fromBinary(o.script)

const tx1Reads = new Map()
const lightTx1 = (id) => {
  let p = tx1Reads.get(id)
  if (p == null) { p = readLightTx1(provider, id); tx1Reads.set(id, p) }
  return p
}

// The bond a buyer funds into their own copy: the value of the collection's template output.
async function bondFromTx1(id) {
  try {
    const tx1 = await provider.getSourceTransaction(id)
    for (const o of tx1.outputs) if (parseTemplateScript(lockOf(o))) return o.value ?? 0
  } catch { }
  return 0
}

// A prop, read once a run: its base image (inflated when gzipped) cached as props/<txid>.webp, and its manifest when
// it carries one. `base` is kept for any prop with a base image, so an older prop without a manifest still drives its
// product's mockup, its geometry then taken from the product's cover; `pm` is set only for a prop that describes
// itself, the kind props.json offers as a swap.
async function resolveProp(txid) {
  const hit = propCache.get(txid)
  if (hit) return hit
  let base = null
  let pm = null
  let disp = null
  try {
    const tx = await getTx(txid)
    let baseBytes = null
    let manifest = null
    for (const o of tx.outputs) {
      const lock = lockOf(o)
      if (baseBytes == null) { const f = parseFileScript(lock); if (f) baseBytes = f.fields.fileBytes }
      if (manifest == null) { const mk = parseMockupScript(lock); if (mk) manifest = mk.manifest }
    }
    let inflated = null
    if (baseBytes) {
      inflated = (baseBytes.length > 2 && baseBytes[0] === 0x1f && baseBytes[1] === 0x8b) ? await decompress(baseBytes) : baseBytes
      const basePath = `props/${txid}.webp`
      if (!existsSync(`${BIGRED}/${basePath}`)) { writeFileSync(`${BIGRED}/${basePath}`, Buffer.from(inflated)); console.log(`  prop base ↓ ${basePath} (${inflated.length} B)`) }
      base = basePath
    }
    pm = manifest ? parseProp(manifest) : null
    // The fabric contour, made from the prop's own base at its print region; the page applies it at pm.contour.
    if (pm?.contour && pm.contour > 0 && pm.place && inflated && imageBackend()) {
      const dispPath = `props/${txid}-disp.webp`
      if (forceRefresh.has(txid) || !existsSync(`${BIGRED}/${dispPath}`)) {
        const rd = ratioDims(pm.ratio)
        const ok = deriveContourMap(inflated, BIGRED, dispPath, { cx: pm.place.x, cy: pm.place.y, wFrac: pm.place.scale, aspect: rd.w / rd.h })
        if (ok) console.log(`  contour map ⚙ ${dispPath} (str ${pm.contour})`)
      }
      if (existsSync(`${BIGRED}/${dispPath}`)) disp = dispPath
    }
  } catch (err) { console.error(`  ! prop resolve failed for ${txid.slice(0, 12)}…:`, err.message) }
  const r = { base, pm, disp }
  propCache.set(txid, r)
  return r
}

// One listing's note and preview, re-read and patched in place, with no catalogue scan: what refresh.php's request
// runs, so a re-tagged or re-published listing updates without waiting for the cron.
const REFRESH_ONE = (process.env.REFRESH_ONE ?? '').trim().toLowerCase()
if (REFRESH_ONE) {
  const list = Array.isArray(cfg.listings) ? cfg.listings : []
  const entry = list.find((l) => (l.collectionId ?? '').toLowerCase() === REFRESH_ONE)
  if (!entry) { console.error(`refresh: ${REFRESH_ONE.slice(0, 12)}… is not a listed collection`); process.exit(2) }
  let pub = entry.publisherPub
  if (!pub) {
    try {
      const tx1 = await lightTx1(REFRESH_ONE)
      for (const o of tx1.outputs) { const t = parseTemplateScript(lockOf(o)); if (t?.publisherPubKeyHex) { pub = t.publisherPubKeyHex; break } }
    } catch { }
  }
  if (!pub) { console.error('refresh: could not determine the publisher key'); process.exit(3) }
  try {
    let changed = false
    const note = await resolveSellerNote(provider, pub, REFRESH_ONE).catch(() => null)
    if (note) {
      if (note.heading) entry.title = note.heading
      if (note.text) entry.description = note.text
      if (note.tags?.length) entry.tags = note.tags
      changed = true
    }
    // A preview is optional (a video or a BMC set has none), so its absence is not an error when the note was read.
    const pv = await resolvePreview(provider, pub, REFRESH_ONE)
    if (pv && pv.bytes.length) { entry.previewClip = savePreviewClip(REFRESH_ONE, pv); changed = true }
    else if (!note) {
      // Neither was found: show what the read saw, to tell a wrong key from a service that did not answer.
      try {
        const pubAddr = addressFromPubHex(pub)
        const heightByTx = new Map()
        for (const h of await provider.getAddressHistory(pubAddr).catch(() => [])) heightByTx.set(h.txId, h.blockHeight || 0)
        for (const t of await provider.getRecentTxIdsForAddress(pubAddr).catch(() => [])) if (!heightByTx.has(t)) heightByTx.set(t, 0)
        const ordered = [...heightByTx.entries()].sort((a, b) => (b[1] || 1e12) - (a[1] || 1e12)).map(([t]) => t)
        console.error(`refresh: nothing resolved (no note, no preview). publisher=${pub.slice(0, 16)}… addr=${pubAddr} totalTxs=${ordered.length} (resolve scans newest ~30)`)
        console.error(`  newest txid8s: ${ordered.slice(0, 14).map((t) => t.slice(0, 8)).join(' ') || '(none: reads returned nothing)'}`)
        const probe = async (url) => {
          try { const r = await queuedFetch(url); return `HTTP ${r.status} (${(await r.text()).length}B)` }
          catch (e) { return `ERR ${e?.cause?.code ?? e?.cause?.message ?? e?.message}` }
        }
        console.error(`  probe WoC tx/hex      : ${await probe(`${WOC_MAIN}/tx/${REFRESH_ONE}/hex`)}`)
        console.error(`  probe WoC addr/history: ${await probe(`${WOC_MAIN}/address/${pubAddr}/history`)}`)
        console.error(`  probe WoC chain/info  : ${await probe(`${WOC_MAIN}/chain/info`)}`)
        console.error(`  proxy env: http_proxy=${process.env.http_proxy ?? '-'} https_proxy=${process.env.https_proxy ?? '-'} HTTPS_PROXY=${process.env.HTTPS_PROXY ?? '-'}`)
      } catch (e) { console.error('  diag failed:', e.message) }
      process.exit(4)
    }
    entry.publisherPub = pub
    if (changed) {
      writeAtomic(LISTINGS, JSON.stringify(cfg, null, 2) + '\n')
      console.log(`refresh: ${REFRESH_ONE.slice(0, 12)}…${note ? ` note (tags=${JSON.stringify(entry.tags)})` : ''}${entry.previewClip ? ` preview=${entry.previewClip}` : ''}`)
    } else console.log(`refresh: ${REFRESH_ONE.slice(0, 12)}… nothing to update`)
    console.log(`Requests this run: ${requests}`)
    process.exit(0)
  } catch (err) { console.error('refresh failed:', err.message); process.exit(5) }
}

console.log(`Scanning site wallet ${addr} (${sitePub.slice(0, 16)}…)`)
// The new watermark sits REORG_BUFFER blocks below the tip, so a transaction at a block boundary or in a reorg is
// read again next run rather than missed.
let maxHeight = scanState.scanHeight
try { for (const e of await provider.getAddressHistory()) if (e.blockHeight && e.blockHeight > maxHeight) maxHeight = e.blockHeight } catch { }
const newScanHeight = Math.max(0, maxHeight - REORG_BUFFER)

// Holdings: only transactions above the watermark are searched for new edition scripts, but every known script's
// coins are read, so the holdings are exact.
const scriptCache = new Map(Object.entries(scanState.scripts))
const held = await scanIncomingEditions(provider, sitePub, { scripts: scriptCache, sinceHeight: scanState.scanHeight })
console.log(`Held editions: ${held.length} (${scriptCache.size} known scripts, watermark ${scanState.scanHeight})`)

// Copies sold through the site, added to the running totals once confirmed.
const siteHash = hexOf(hash160Bytes(hexBytes(sitePub))).toLowerCase()
const salesByCol = new Map(Object.entries(scanState.salesByCol).map(([k, v]) => [k, { ...v }]))
const saleTxids = new Set(scanState.saleTxids)
try {
  const my = await scanMySales(provider, { myPubKeyHex: sitePub, myHash: siteHash, sinceHeight: scanState.scanHeight, maxTxs: 1500 })
  let added = 0
  for (const s of my.sales) {
    if (s.height <= 0 || saleTxids.has(s.txId)) continue
    saleTxids.add(s.txId)
    if (s.holderFeeSats > 0) { const c = salesByCol.get(s.collectionId) ?? { count: 0, sats: 0 }; c.count++; c.sats += s.holderFeeSats; salesByCol.set(s.collectionId, c); added++ }
  }
  const total = [...salesByCol.values()].reduce((s, v) => s + v.count, 0)
  console.log(`Sales scan: +${added} new · ${total} total across ${salesByCol.size} collection(s)`)
} catch (err) { console.error('  ! sales scan failed (listings still build):', err.message) }

// One record per collection (the wallet may hold several copies of one), newest first.
const byCol = new Map()
for (const e of held) if (!byCol.has(e.tx1RefHex)) byCol.set(e.tx1RefHex, e)
const heldSorted = [...byCol.values()].sort((a, b) => (b.height ?? 0) - (a.height ?? 0))

// An empty answer while the catalogue is not empty is a service failure, not an empty wallet: nothing is written, and
// the next run tries again. Most of the catalogue missing at once is treated the same way for pruning.
if (byCol.size === 0 && existing.size > 0) {
  console.error(`! scan returned no held editions while the catalog has ${existing.size}: nothing written, nothing pruned`)
  process.exit(3)
}
const pruneThisRun = prune && byCol.size * 2 >= existing.size
if (prune && !pruneThisRun) console.error(`! only ${byCol.size} of ${existing.size} catalogued editions seen this run: not pruning`)

const out = []
for (const e of heldSorted) {
  const id = e.tx1RefHex
  if (HIDDEN.has(id.toLowerCase())) { console.log(`  ⊘ hidden (not displayed): ${id.slice(0, 12)}…`); continue }
  const prev = existing.get(id)

  // The held copy's covenant must match, byte for byte, the rules its collection committed to; one that does not is
  // never listed. A confirmed outpoint is checked once; a sale moves the copy, and the new outpoint is checked again.
  const op = `${e.txId}:${e.outputIndex}`
  if (scanState.verified[id] === op) {
    verifiedNow[id] = op
  } else {
    try {
      const tokenTx = await getTx(e.txId)
      const vr = await verifyEditionCovenant(tokenTx, e.outputIndex, { getRawTransaction: lightTx1 })
      if (!vr.valid) { console.log(`  ✗ HIDDEN (genesis verify failed): ${id.slice(0, 12)}… ${vr.reason}`); continue }
      if (e.height > 0) verifiedNow[id] = op
    } catch (err) { console.log(`  ✗ HIDDEN (genesis verify error): ${id.slice(0, 12)}… ${err.message}`); continue }
  }
  let issuedAt = prev?.issuedAt ?? null
  if (issuedAt == null) { try { const conf = await provider.getTxConfirmation(id); if (conf?.time) issuedAt = conf.time } catch { } }

  // The collection's own metadata and covers: the fallback when there is no note, and where the covers come from.
  let tokenName = '', storeDesc = '', cover = prev?.cover ?? null
  let backCover = prev?.backCover ?? null
  let mkManifest = null
  let coverRawBytes = null
  let mockupMeta = null
  let publisherPub = null
  try {
    const tx1 = await lightTx1(id)
    for (const o of tx1.outputs) {
      const lock = lockOf(o)
      const t = parseTemplateScript(lock)
      if (t) { if (!tokenName) tokenName = t.fields.tokenName ?? ''; if (!publisherPub) publisherPub = t.publisherPubKeyHex }
      const s = parseStorefrontScript(lock)
      if (s) {
        if (!storeDesc) storeDesc = s.fields.description ?? ''
        const isImg = (m) => (m ?? '').toLowerCase().startsWith('image/')
        const b = s.fields.coverBytes
        if (b && b.length && isImg(s.fields.coverMimeType)) {
          const path = `covers/${id}.${imgExt(s.fields.coverMimeType ?? '')}`
          if (!existsSync(`${BIGRED}/${path}`)) { writeFileSync(`${BIGRED}/${path}`, Buffer.from(b)); console.log(`  cover ↓ ${path} (${b.length} B)`) }
          cover = path
          coverRawBytes = b
        }
        // A back cover only when it is an image: anything else (a zip put in that slot at mint) would flip to nothing.
        const bb = s.fields.backCoverBytes
        if (bb && bb.length && isImg(s.fields.backCoverMimeType)) {
          const path = `covers/${id}-back.${imgExt(s.fields.backCoverMimeType ?? '')}`
          if (!existsSync(`${BIGRED}/${path}`)) { writeFileSync(`${BIGRED}/${path}`, Buffer.from(bb)); console.log(`  back-cover ↓ ${path} (${bb.length} B)`) }
          backCover = path
        } else {
          backCover = null
        }
      }
      const mk = parseMockupScript(lock)
      if (mk) mkManifest = mk.manifest
    }
  } catch (err) { console.error(`  ! TX1 fetch failed for ${id.slice(0, 12)}…:`, err.message) }

  // A mockup's design samples, made by the host's image tool: a watermarked one as the card and share cover
  // (covers/<id>.webp) and a clean one the page composites onto the prop (covers/<id>-clean.webp). With no image tool
  // the raw preview cover stays.
  if (mkManifest && coverRawBytes) {
    const cleanPath = `covers/${id}-clean.webp`
    if (imageBackend() && (forceRefresh.has(id) || !existsSync(`${BIGRED}/${cleanPath}`))) {
      const ok = makeSamples(coverRawBytes, BIGRED, `covers/${id}.webp`, cleanPath, { domain: SITE_DOMAIN, maxDim: 800, quality: 82 })
      if (ok) console.log(`  mockup samples ⚙ covers/${id}.webp (watermarked) + ${cleanPath}`)
      else console.error(`  ! mockup sample gen failed for ${id.slice(0, 12)}… (no image tool?): keeping raw preview`)
    }
    if (existsSync(`${BIGRED}/covers/${id}.webp`)) cover = `covers/${id}.webp`

    // The default composite's geometry: from the prop's own manifest, or for an older one-off, from the product cover.
    try {
      const cov = parseCover(mkManifest)
      const propTxid = cov?.prop.tx ?? null
      const { base, pm, disp } = propTxid ? await resolveProp(propTxid) : { base: null, pm: null, disp: null }
      const contourPart = disp && pm?.contour ? { disp, contour: pm.contour } : {}
      if (pm && base && propTxid) {
        propsForIndex.set(propTxid, { txid: propTxid, ratio: pm.ratio, base, place: pm.place, warp: pm.warp, fabric: pm.fabric, ...(pm.name ? { name: pm.name } : {}), ...contourPart })
      }
      const geom = pm
        ? { ratio: pm.ratio, place: pm.place, warp: pm.warp, fabric: pm.fabric }
        : (cov?.place ? { ratio: 0, place: { x: cov.place.x, y: cov.place.y, scale: cov.place.scale, rot: cov.place.rot, skewX: cov.place.skewX, skewY: cov.place.skewY }, warp: cov.warp, fabric: cov.place.fabric } : null)
      if (geom && base && existsSync(`${BIGRED}/${cleanPath}`)) {
        mockupMeta = { clean: cleanPath, prop: propTxid, base, ratio: geom.ratio, place: geom.place, warp: geom.warp, fabric: geom.fabric, ...contourPart }
      }
    } catch (err) { console.error(`  ! mockup meta failed for ${id.slice(0, 12)}…:`, err.message) }
  }

  // The public "listen before you buy" clip, resolved once (or on a refresh). resolvePreview takes only a preview the
  // publisher's own key wrote, so no one else can put a sample on a listing.
  let previewClip = prev?.previewClip ?? null
  if (publisherPub && (forceRefresh.has(id) || !previewClip || !existsSync(`${BIGRED}/${previewClip}`))) {
    try {
      const pv = await resolvePreview(provider, publisherPub, id)
      if (pv && pv.bytes.length) previewClip = savePreviewClip(id, pv)
    } catch (err) { console.error(`  ! preview resolve failed for ${id.slice(0, 12)}…:`, err.message) }
  }

  // Title, description and tags come from the note carried with the held copy; on a refresh, from the publisher's
  // newest note, so a re-tag lands without a new copy being onboarded.
  let note = e.sellerNote
  if (publisherPub && forceRefresh.has(id)) {
    try { const live = await resolveSellerNote(provider, publisherPub, id); if (live) note = live }
    catch (err) { console.error(`  ! note resolve failed for ${id.slice(0, 12)}…:`, err.message) }
  }
  const price = e.terms.publisherFeeSats + e.terms.holderFeeSats
  const bond = e.terms.tokenSats ?? 0
  // The content type is read from the content file's head; the bucket is worked out again each run, so a new rule
  // re-sorts an older listing.
  let ctype = prev?.ctype
  if (ctype === undefined) ctype = (await contentTypeFromTx1(provider, id)) ?? undefined
  const category = ctype ? contentCategory(ctype.mime, ctype.fileName) : prev?.category
  const entry = {
    collectionId: id,
    genesisTxid: id,
    issuedAt,
    title: note?.heading || prev?.title || tokenName || '(untitled)',
    description: note?.text || prev?.description || storeDesc || '',
    priceSats: price,
    bondSats: bond,
    tags: (note?.tags && note.tags.length ? note.tags : prev?.tags) ?? [],
    ...(category ? { category } : {}),
    cover: cover ?? prev?.cover ?? '',
    ...(backCover ? { backCover } : {}),
    ...(mockupMeta ? { mockup: mockupMeta } : {}),
    ...(previewClip ? { previewClip } : {}),
    ...(publisherPub ? { publisherPub } : {}),
    salesCount: salesByCol.get(id)?.count ?? 0,
    salesSats: salesByCol.get(id)?.sats ?? 0,
  }
  out.push(entry)
  const src = note ? 'note' : prev ? 'kept' : 'metadata'
  console.log(`  ✓ ${id.slice(0, 12)}… "${entry.title}" [${src}] ${price}+${bond} bond = ${price + bond} sats cat=${category ?? '?'} tags=${JSON.stringify(entry.tags)}`)
}

// Listings the wallet no longer holds: dropped when pruning, otherwise kept with a warning.
for (const [id, l] of existing) {
  if (byCol.has(id)) continue
  if (HIDDEN.has(id.toLowerCase())) continue
  if (pruneThisRun) { console.log(`  ✗ pruned (not onboarded): ${id.slice(0, 12)}… "${l.title}"`); continue }
  if (!l.bondSats) l.bondSats = await bondFromTx1(id)
  console.log(`  ⚠ kept but NOT held by site wallet: ${id.slice(0, 12)}… "${l.title}" (bond ${l.bondSats}): onboard a copy to make it canonical (or run --prune)`)
  out.push(l)
}

writeShortLinks({ bigred: BIGRED, siteUrl: SITE_URL, out, imageDims: fileImageDims })

// The genesis collection's title, description and covers: every egg's where its cover note does not say otherwise.
// Its covers are saved as an edition's are.
async function eggCollection() {
  const id = FOENXYZ_COLLECTION
  const c = { title: '', description: '', cover: '', backCover: null }
  try {
    for (const o of (await lightTx1(id)).outputs) {
      const lock = lockOf(o)
      const t = parseTemplateScript(lock)
      if (t && !c.title) c.title = t.fields.tokenName ?? ''
      const s = parseStorefrontScript(lock)
      if (s == null) continue
      if (!c.description) c.description = s.fields.description ?? ''
      for (const [bytes, mime, name, side] of [[s.fields.coverBytes, s.fields.coverMimeType, id, 'cover'], [s.fields.backCoverBytes, s.fields.backCoverMimeType, `${id}-back`, 'backCover']]) {
        if (!bytes?.length || !(mime ?? '').toLowerCase().startsWith('image/')) continue
        const path = `covers/${name}.${imgExt(mime)}`
        if (!existsSync(`${BIGRED}/${path}`)) { writeFileSync(`${BIGRED}/${path}`, Buffer.from(bytes)); console.log(`  egg cover ↓ ${path} (${bytes.length} B)`) }
        c[side] = path
      }
    }
  } catch (err) { console.error(`  ! the genesis collection could not be read (${id.slice(0, 12)}…):`, err.message) }
  return c
}

// The eggs, written beside the editions. As with editions, an empty answer while the catalogue has eggs is taken as a
// service failure, and the eggs listed stay as they were.
let eggs = Array.isArray(cfg.eggs) ? cfg.eggs : []
let eggState = scanState.eggs
try {
  const found = await listEggs(provider, sitePub, eggState, {
    collection: eggCollection, refresh: forceRefresh.has(FOENXYZ_COLLECTION),
    ownerNote: (pub) => resolveSellerNote(provider, pub, FOENXYZ_COLLECTION).catch(() => null),
  })
  if (found.held === 0 && eggs.length > 0) console.error(`! egg scan found none while the catalog has ${eggs.length}: eggs kept as they were`)
  else { eggs = found.eggs; eggState = { scanHeight: newScanHeight, ...found.state } }
  console.log(`Eggs: ${eggs.length} listed`)
} catch (err) { console.error('  ! egg scan failed (editions still written):', err.message) }

writeAtomic(LISTINGS, JSON.stringify({ ...cfg, sitePubKey: sitePub, affRefCode, listings: out, eggs }, null, 2) + '\n')
console.log(`\nWrote ${out.length} listing(s) + short links → ${LISTINGS}`)

writePages({
  bigred: BIGRED, siteUrl: SITE_URL, statePath: `${STORE}/pages.json`, oldStatePath: `${BIGRED}/.pages-state.json`,
  out, forceRefresh, imageDims: fileImageDims,
})

const propsOut = [...propsForIndex.values()].sort((a, b) => a.ratio - b.ratio || a.txid.localeCompare(b.txid))
writeAtomic(`${BIGRED}/props.json`, JSON.stringify({ props: propsOut }, null, 2) + '\n')
console.log(`Wrote ${propsOut.length} prop(s) → ${BIGRED}/props.json`)

// Saved only after a whole run, so a run that fails part way leaves the last good state for the next one.
scanState = { scanHeight: newScanHeight, scripts: Object.fromEntries(scriptCache), salesByCol: Object.fromEntries(salesByCol), saleTxids: [...saleTxids], verified: verifiedNow, eggs: eggState }
writeAtomic(STATE_FILE, JSON.stringify(scanState) + '\n')
console.log(`Scan state saved (watermark ${newScanHeight} · ${scriptCache.size} scripts · ${saleTxids.size} counted sales)`)

if (forceRefresh.size) { try { unlinkSync(REFRESH_QUEUE_FILE); console.log(`Cleared preview refresh queue (${forceRefresh.size} id(s))`) } catch { } }
console.log(`Requests this run: ${requests}`)
