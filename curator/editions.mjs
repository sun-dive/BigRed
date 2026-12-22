// Big Red — © 2026 sun-dive — Licensed under the Business Source License 1.1 (see LICENSE).
// Parts of an edition's listing that verification by SPV gives without waiting for a block: its copies sold.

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
