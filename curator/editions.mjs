// Big Red — © 2026 sun-dive — Licensed under the Business Source License 1.1 (see LICENSE).
// Parts of an edition's listing that verification by SPV gives without waiting for a block: its copies sold and its
// issue date.

// Copies sold through the site, added to each collection's running total once seen. A sale is kept by its txid, so a
// run that reads it again, mined or not, never counts it twice; one that paid the site no holder fee is not a copy the
// site sold. Returns how many were added.
export function addSales(sales, salesByCol, saleTxids) {
  let added = 0
  for (const s of sales) {
    if (saleTxids.has(s.txId)) continue
    saleTxids.add(s.txId)
    if (!(s.holderFeeSats > 0)) continue
    const c = salesByCol.get(s.collectionId) ?? { count: 0, sats: 0 }
    c.count++
    c.sats += s.holderFeeSats
    salesByCol.set(s.collectionId, c)
    added++
  }
  return added
}

// The issue date: the genesis block's time; until the genesis is in a block, the time the curator first saw the
// collection, marked `issuedSeen`, so a new listing is dated and sorted as new from its first run. `prev` is the
// listing as last written, `blockTimeOf()` the genesis block's time (null while it waits), `now` this run's time. A date
// taken from a block is kept, and its block is not asked again.
export async function issueDate(prev, blockTimeOf, now) {
  if (prev?.issuedAt != null && !prev.issuedSeen) return { issuedAt: prev.issuedAt }
  let t = null
  try { t = await blockTimeOf() } catch { }
  if (t) return { issuedAt: t }
  return { issuedAt: prev?.issuedAt ?? now, issuedSeen: true }
}
