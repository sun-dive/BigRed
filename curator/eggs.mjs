// Big Red — © 2026 sun-dive — Licensed under the Business Source License 1.1 (see LICENSE).
// The foenxyz eggs the site wallet holds, each listed once it is proved back to the genesis egg. A copy is bought by
// replicating the egg: the copy's bond (the egg's own value), the egg's fee to its owner and its reward to the holder,
// which is the site. Phoenixes are not sold here. A proved outpoint is kept, so no egg is walked twice.
import { scanIncomingFoenxyz, walkFoenxyz, parseFoenxyzScript, FOENXYZ_PHASE, fromHex, toHex } from './pharlap2.mjs'

export const EGG_CHECKOUT = 'https://smartnfts.com/#fx='

// state: { scanHeight, scripts: [lock hex], proved: { outpoint: steps back to the genesis egg } }
export async function listEggs(provider, sitePub, state) {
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
  const eggs = []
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
    if (r.result === 'waiting') { console.log(`  ⏳ egg ${outpoint.slice(0, 12)}… waiting for a block, ${r.steps} step(s) back`); continue }
    if (r.result !== 'proved') { console.log(`  ✗ egg ${outpoint.slice(0, 12)}… not proved: ${r.reason}`); continue }
    eggs.push({
      outpoint,
      generation: s.generation,
      priceSats: s.fee + s.reward,
      bondSats: t.satoshis,
      feeSats: s.fee,
      rewardSats: s.reward,
      traits: [...s.traits],
      owner: toHex(s.owner),
      steps: r.steps,
      checkout: `${EGG_CHECKOUT}${outpoint}`,
    })
    console.log(`  🥚 ${outpoint.slice(0, 12)}… generation ${s.generation}, ${r.steps} step(s) back to the genesis egg, ${s.fee + s.reward}+${t.satoshis} bond = ${s.fee + s.reward + t.satoshis} sats a copy`)
  }
  return { eggs, held: held.length, state: { scripts: [...heldScripts], proved } }
}
