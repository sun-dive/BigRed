// Big Red — © 2026 sun-dive — Licensed under the Business Source License 1.1 (see LICENSE).
// The foenxyz eggs the site wallet holds, each listed once its walk reaches the genesis egg. Verification is SPV, so an
// egg whose newest steps still wait for a block is listed too. A copy is bought by replicating the egg: the copy's bond
// (the egg's own value), the egg's fee to its owner and its reward to the holder, which is the site. A sale keeps the
// egg at the replication's output 0, so its copies sold are the replications along its own line since it came to the
// site. Phoenixes are not sold here. A proved outpoint is kept, so no egg is walked twice.
// Each egg is listed as an edition is: its title, description and tags from the cover note it came with, otherwise
// the genesis collection's own; the collection's covers; and on a refresh of the collection, its owner's newest note,
// as an edition takes its publisher's.
import {
  scanIncomingFoenxyz, walkFoenxyz, tokenOutputsOf, parseFoenxyzScript, FOENXYZ_PHASE, FOENXYZ_GENESIS, FOENXYZ_COLLECTION,
  fromHex, toHex, wireToTxid,
} from './pharlap2.mjs'

export const EGG_CHECKOUT = 'https://smartnfts.com/#fx='

// One egg's listing, shaped as an edition's so the page shows it among them: `s` its state, `note` the cover note it
// came with (or none), `collection` the genesis collection's title, description and covers, `sold` its copies sold.
export function eggListing({ outpoint, s, satoshis, steps, note, collection, sold = 0 }) {
  return {
    kind: 'egg',
    outpoint,
    collectionId: FOENXYZ_COLLECTION,
    genesisTxid: FOENXYZ_GENESIS.split(':')[0],
    issuedAt: s.laid,
    title: note?.heading || collection.title || 'foenxyz egg',
    description: note?.text || collection.description || '',
    tags: note?.tags && note.tags.length ? note.tags : [],
    cover: collection.cover ?? '',
    ...(collection.backCover ? { backCover: collection.backCover } : {}),
    generation: s.generation,
    priceSats: s.fee + s.reward,
    bondSats: satoshis,
    feeSats: s.fee,
    rewardSats: s.reward,
    traits: [...s.traits],
    owner: toHex(s.owner),
    steps,
    checkout: `${EGG_CHECKOUT}${outpoint}`,
    salesCount: sold,
  }
}

// Only a replication puts an egg at output 1, the copy; the egg it keeps is at output 0 (the walk's own reading of a
// spend). The outpoint the egg at output 0 of `tx` was kept from by a replication, or null.
function keptFrom(tx) {
  for (const i of tx.inputs) {
    const from = wireToTxid(i.txid)
    if (tokenOutputsOf(tx, from, i.vout).includes(1)) return `${from}:${i.vout}`
  }
  return null
}

// The copies sold from an egg the site holds: the replications along its own line, back to the spend that brought it
// to the site. `counted` holds the copies sold up to an outpoint an earlier run listed, so only new sales are read.
export async function copiesSold(outpoint, getTx, counted = {}) {
  let n = 0, at = outpoint
  while (counted[at] == null) {
    const [txid, vout] = at.split(':')
    const from = vout === '0' ? keptFrom(await getTx(txid)) : null
    if (from == null) return n
    n++
    at = from
  }
  return n + counted[at]
}

// state: { scanHeight, scripts: [lock hex], proved: { outpoint: steps back to the genesis egg },
//          sold: { outpoint listed: its copies sold } }
// opts: collection() the genesis collection's title, description and covers, asked once an egg is proved; refresh,
// the collection's refresh is asked for; ownerNote(pubHex) an owner's newest cover note for the collection
export async function listEggs(provider, sitePub, state, opts = {}) {
  const scripts = new Set(state.scripts ?? [])
  const held = await scanIncomingFoenxyz(provider, sitePub, { scripts, sinceHeight: state.scanHeight ?? -1 })
  const proved = { ...(state.proved ?? {}) }
  const known = new Map(Object.entries(proved))
  const deps = {
    getTx: (id) => provider.getSourceTransaction(id),
    getProof: (id) => provider.getMerkleProof(id),
    getHeader: (height) => provider.getBlockHeader(height),
    getBlockOf: (id) => provider.getTxConfirmation(id),
    getHeaderBytes: (hash) => provider.getBlockHeaderBytes(hash),
  }
  let collection = null
  const eggs = []
  const sold = {}
  const heldScripts = new Set()
  for (const t of held) {
    heldScripts.add(t.lockHex)
    const s = parseFoenxyzScript(fromHex(t.lockHex))
    const outpoint = `${t.txId}:${t.outputIndex}`
    if (s == null) continue
    if (s.phase !== FOENXYZ_PHASE.EGG) { console.log(`  ⊘ a phoenix, not sold here: ${outpoint.slice(0, 12)}…`); continue }
    let r
    try { r = await walkFoenxyz(outpoint, deps, { script: t.lockHex, known }) }
    catch (err) { console.log(`  ⏳ egg ${outpoint.slice(0, 12)}… not traced yet: ${err.message}`); continue }
    for (const [o, n] of r.proved ?? []) { proved[o] = n; known.set(o, n) }
    if (r.result !== 'proved' && r.result !== 'waiting') { console.log(`  ✗ egg ${outpoint.slice(0, 12)}… not proved: ${r.reason}`); continue }
    collection ??= (opts.collection ? await opts.collection() : null) ?? {}
    let note = t.sellerNote ?? null
    if (opts.refresh && opts.ownerNote) { const live = await opts.ownerNote(toHex(s.owner)); if (live) note = live }
    sold[outpoint] = await copiesSold(outpoint, deps.getTx, state.sold ?? {})
    const egg = eggListing({ outpoint, s, satoshis: t.satoshis, steps: r.steps, note, collection, sold: sold[outpoint] })
    eggs.push(egg)
    console.log(`  🥚 ${outpoint.slice(0, 12)}… "${egg.title}" [${note ? 'note' : 'collection'}] generation ${s.generation}, ${r.steps} step(s) back to the genesis egg` +
      `${r.waiting ? ` (${r.waiting} not yet in a block)` : ''}, ${egg.salesCount} sold, ${s.fee + s.reward}+${t.satoshis} bond = ${s.fee + s.reward + t.satoshis} sats a copy`)
  }
  return { eggs, held: held.length, state: { scripts: [...heldScripts], proved, sold } }
}
