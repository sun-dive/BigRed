// Big Red — © 2026 sun-dive — Licensed under the Business Source License 1.1 (see LICENSE).
// An edition's copies sold, counted once seen (editions.mjs, addSales), and its issue date, the time the curator first
// saw it until its genesis is in a block (issueDate).
//
//   node test/editions.mjs
import { addSales, issueDate } from '../editions.mjs'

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

// One collection's issue date over four runs: first seen, still waiting, its block, and after
const NOW = 1797900000, BLOCK = NOW + 300
let asked = 0
const waiting = async () => { asked++; return null }
const mined = async () => { asked++; return BLOCK }
const first = await issueDate(undefined, waiting, NOW)
ok(first.issuedAt === NOW && first.issuedSeen === true, '★★ a new collection whose genesis is not in a block: dated when first seen')
const second = await issueDate(first, waiting, NOW + 900)
ok(second.issuedAt === NOW && second.issuedSeen === true, 'still waiting at the next run: the time first seen kept')
const third = await issueDate(second, mined, NOW + 1800)
ok(third.issuedAt === BLOCK && !('issuedSeen' in third), "★ its genesis in a block: the block's time")
asked = 0
const fourth = await issueDate(third, mined, NOW + 2700)
ok(fourth.issuedAt === BLOCK && asked === 0, "a date from a block is kept, and its block not asked again")
ok((await issueDate({ issuedAt: 1783489730 }, mined, NOW)).issuedAt === 1783489730, 'a listing dated by its block before this keeps its date')
ok((await issueDate(undefined, async () => { throw new Error('no answer') }, NOW)).issuedSeen === true,
   'no answer from the service: dated when first seen, and asked again next run')

console.log(`\n${fail === 0 ? '✅' : '⚠'}  ${pass} passed · ${fail} failed   [editions · sales and issue dates without waiting for a block]`)
process.exit(fail === 0 ? 0 : 1)
