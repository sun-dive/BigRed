// Big Red — © 2026 sun-dive — Licensed under the Business Source License 1.1 (see LICENSE).
// An edition's copies sold, counted once seen (editions.mjs, addSales).
//
//   node test/editions.mjs
import { addSales } from '../editions.mjs'

let pass = 0, fail = 0
const ok = (c, w) => { c ? pass++ : (fail++, console.log(`  ✗ ${w}`)) }

const A = 'a'.repeat(64), B = 'b'.repeat(64)
const tx = (c) => c.repeat(64)
const sale = (txId, collectionId, height, holderFeeSats = 1) => ({ txId, collectionId, height, holderFeeSats })
const salesByCol = new Map(), saleTxids = new Set()

ok(addSales([sale(tx('1'), A, 0)], salesByCol, saleTxids) === 1 && salesByCol.get(A).count === 1,
   '★★ a sale not yet in a block is counted (SPV)')
ok(addSales([sale(tx('1'), A, 980900)], salesByCol, saleTxids) === 0 && salesByCol.get(A).count === 1,
   '★ the same sale read again once mined is not counted twice')
ok(addSales([sale(tx('2'), A, 0, 3), sale(tx('3'), B, 980901)], salesByCol, saleTxids) === 2 &&
   salesByCol.get(A).count === 2 && salesByCol.get(A).sats === 4 && salesByCol.get(B).count === 1,
   'each collection its own count, and the holder fees it paid the site')
ok(addSales([sale(tx('4'), A, 0, 0)], salesByCol, saleTxids) === 0 && salesByCol.get(A).count === 2 && saleTxids.has(tx('4')),
   'a sale that paid the site no holder fee is no copy the site sold')

console.log(`\n${fail === 0 ? '✅' : '⚠'}  ${pass} passed · ${fail} failed   [editions · sales without waiting for a block]`)
process.exit(fail === 0 ? 0 : 1)
