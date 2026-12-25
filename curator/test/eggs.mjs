// Big Red — © 2026 sun-dive — Licensed under the Business Source License 1.1 (see LICENSE).
// An egg's listing, shaped as an edition's (eggs.mjs, eggListing): its title, description and tags from the cover note
// it came with, otherwise the genesis collection's; the collection's covers; its price, bond, generation and checkout.
// Its copies sold, counted along its line (copiesSold), and an egg listed before its newest sale is in a block (listEggs).
//
//   node test/eggs.mjs
import { eggListing, EGG_CHECKOUT, copiesSold, listEggs } from '../eggs.mjs'
import { FOENXYZ_COLLECTION, FOENXYZ_GENESIS, FOENXYZ_PHASE, fromHex, toHex } from '../pharlap2.mjs'
import { foenxyzScript } from '../../../PharLap2/src/foenxyz.js'
import { foenxyzUnlock, scriptHashOf } from '../../../PharLap2/src/foenxyzBuilder.js'
import { publishSellerNote } from '../../../PharLap2/src/sellerNote.js'
import { Signer } from '../../../PharLap2/impl/js/signer.mjs'
import { Tx } from '../../../PharLap2/impl/js/transaction.mjs'

let pass = 0, fail = 0
const ok = (c, w) => { c ? pass++ : (fail++, console.log(`  ✗ ${w}`)) }

const s = { generation: 1, fee: 1, reward: 1, laid: 1797887387, traits: new Uint8Array(42).fill(63), owner: new Uint8Array(33).fill(2) }
const collection = {
  title: 'foenxyz: the egg that fell from the sky', description: 'No one knows where the very first egg came from.',
  cover: `covers/${FOENXYZ_COLLECTION}.webp`, backCover: `covers/${FOENXYZ_COLLECTION}-back.webp`,
}
const outpoint = 'ec97bc7f512727fc981dd9029e3869cba6f1c2e6da339ca0b67dfd36db8bfb65:1'
const base = { outpoint, s, satoshis: 1, steps: 2, collection }

const noted = eggListing({ ...base, note: { heading: 'A copy of the very first egg', text: 'Raise it under the moon.', tags: ['foenxyz', 'genesis'] } })
ok(noted.title === 'A copy of the very first egg' && noted.description === 'Raise it under the moon.' && noted.tags.join() === 'foenxyz,genesis',
   "★★ with the cover note it came with: the note's heading, words and tags")
const bare = eggListing({ ...base, note: null })
ok(bare.title === collection.title && bare.description === collection.description && bare.tags.length === 0,
   "★★ with none: the genesis collection's title and story, no tags")
const wordsOnly = eggListing({ ...base, note: { text: 'Only words.' } })
ok(wordsOnly.title === collection.title && wordsOnly.description === 'Only words.', "a note with no heading: the collection's title, the note's words, as an edition's")
ok(bare.kind === 'egg' && bare.outpoint === outpoint && bare.collectionId === FOENXYZ_COLLECTION && bare.genesisTxid === FOENXYZ_GENESIS.split(':')[0] &&
   bare.cover === collection.cover && bare.backCover === collection.backCover && bare.checkout === `${EGG_CHECKOUT}${outpoint}` &&
   bare.checkout === `https://smartnfts.com/#fx=${outpoint}`,
   "an egg of the genesis collection, proved to the genesis egg, with the collection's covers; bought at the egg's own link")
ok(bare.priceSats === 2 && bare.bondSats === 1 && bare.feeSats === 1 && bare.rewardSats === 1 && bare.generation === 1 && bare.issuedAt === s.laid &&
   bare.salesCount === 0 && bare.steps === 2, '3 sats a copy (fee and reward 2, the bond 1), generation 1, dated when its family was laid')
ok(!('backCover' in eggListing({ ...base, note: null, collection: { ...collection, backCover: null } })), 'no back cover in the collection: none listed')
ok(bare.salesCount === 0 && eggListing({ ...base, note: null, sold: 5 }).salesCount === 5, 'its copies sold, as an edition its sales')

// Fake transactions read as the chain's are: each input with the real unlock pushes of its spend (1 a replication,
// 2 a transfer), each egg a real foenxyz script.
const SITE = new Uint8Array(33).fill(2), BUYER = new Uint8Array(33).fill(3), EARLIER = new Uint8Array(33).fill(4)
const REPLICATE = 1, TRANSFER = 2
const id = (c) => c.repeat(64)
const egg = (holder, born) => ({ value: 1, script: foenxyzScript({ ...s, phase: FOENXYZ_PHASE.EGG, holder, born: new Uint8Array(32).fill(born), stage: 0 }) })
const pay = { value: 1, script: Uint8Array.of(0x76, 0xa9, 0x14, ...new Uint8Array(20), 0x88, 0xac) }
const funding = () => ({ txid: fromHex(id('f')).reverse(), vout: 0, script: Uint8Array.of(0x01, 0xaa, 0x01, 0xbb) })
const txs = new Map()
// tx `c` spends the egg at `from` by `kind`: a replication keeps it at output 0 and puts the copy at 1
function spend(c, from, kind, { holder = SITE, born = 9 } = {}) {
  const [txid, vout] = from.split(':')
  const unlock = foenxyzUnlock({ inputs: { spend: kind }, preimage: [] })
  const outputs = kind === REPLICATE ? [egg(holder, born), egg(BUYER, born), pay, pay] : [egg(holder, born), pay]
  txs.set(id(c), { txid: () => id(c), inputs: [{ txid: fromHex(txid).reverse(), vout: Number(vout), script: unlock }, funding()], outputs })
  return `${id(c)}:0`
}
txs.set(id('0'), { txid: () => id('0'), inputs: [funding()], outputs: [egg(EARLIER, 9)] })
const earlierSale = spend('1', `${id('0')}:0`, REPLICATE, { holder: EARLIER })
const onboarded = spend('a', earlierSale, TRANSFER)
const sale1 = spend('b', onboarded, REPLICATE)
const sale2 = spend('c', sale1, REPLICATE)
const reads = []
const getTx = async (txid) => { reads.push(txid); return txs.get(txid) }

ok(await copiesSold(sale2, getTx) === 2, "★★ two replications since the egg came to the site: 2 sold; the earlier holder's sale, before its transfer here, is not")
ok(await copiesSold(onboarded, getTx) === 0, 'just come to the site: none sold')
ok(await copiesSold(`${id('c')}:1`, getTx) === 0, "a copy the site bought, at a replication's output 1, starts a line of its own: none sold")
const sale3 = spend('d', sale2, REPLICATE)
reads.length = 0
ok(await copiesSold(sale3, getTx, { [sale2]: 2 }) === 3 && reads.join() === id('d'), '★ a later run reads only the new sale: 3 sold')

// listEggs on a provider that has no block for the newest sale yet
txs.set(id('9'), { txid: () => id('9'), inputs: [funding()], outputs: [pay] })
const stray = spend('e', `${id('9')}:0`, REPLICATE, { born: 7 })
const unspent = new Map([sale3, stray].map((o) => [scriptHashOf(txs.get(o.split(':')[0]).outputs[0].script), [{ txId: o.split(':')[0], outputIndex: 0, satoshis: 1 }]]))
const provider = {
  getFullAddressHistory: async () => [{ txId: id('d'), blockHeight: 0 }, { txId: id('e'), blockHeight: 0 }],
  getUtxos: async () => [],
  getSourceTransaction: async (txid) => txs.get(txid) ?? Promise.reject(new Error(`no transaction ${txid}`)),
  getUnspentByScriptHash: async (hash) => unspent.get(hash) ?? [],
  getMerkleProof: async () => null,
  getBlockHeader: async () => null, getTxConfirmation: async () => null, getBlockHeaderBytes: async () => null,
}
const log = console.log
console.log = () => {}
let listed
try {
  listed = await listEggs(provider, toHex(SITE), { scanHeight: -1, scripts: [], proved: { [sale2]: 6 }, sold: { [sale2]: 2 } },
    { collection: async () => collection })
} finally { console.log = log }
const [first] = listed.eggs
ok(listed.held === 2 && listed.eggs.length === 1 && first.outpoint === sale3 && first.steps === 7 && first.salesCount === 3 && listed.state.sold[sale3] === 3,
   '★★ its newest sale not yet in a block (SPV): listed at its new outpoint, 7 steps back, 3 sold, the count kept for the next run')
ok(!listed.eggs.some((e) => e.outpoint === stray), 'an egg whose line does not go back to a foenxyz token is not listed')

// A note is written once, where its writer's 1 sat sits, and no sale carries one (Phar Lap 2.23): the egg the site
// holds is listed with the note of whoever gave it to the site, else its family's owner's, else the collection's.
{
  const giver = Signer.fromPrivateKey(new Uint8Array(32).fill(5)), owner = Signer.fromPrivateKey(new Uint8Array(32).fill(6))
  const egg2 = (holder) => ({ value: 1, script: foenxyzScript({ ...s, owner: owner.publicKey(), phase: FOENXYZ_PHASE.EGG, holder, born: new Uint8Array(32).fill(8), stage: 0 }) })
  const line = new Map()
  const step = (c, from, kind, holder) => {
    const [txid, vout] = from.split(':')
    const outputs = kind === REPLICATE ? [egg2(holder), egg2(BUYER), pay, pay] : [egg2(holder), pay]
    line.set(id(c), { txid: () => id(c), inputs: [{ txid: fromHex(txid).reverse(), vout: Number(vout), script: foenxyzUnlock({ inputs: { spend: kind }, preimage: [] }) }, funding()], outputs })
    return `${id(c)}:0`
  }
  line.set(id('2'), { txid: () => id('2'), inputs: [funding()], outputs: [egg2(giver.publicKey())] })
  const given = step('3', `${id('2')}:0`, TRANSFER, SITE)
  const held = step('4', given, REPLICATE, SITE)
  let n = 0
  const noteBy = async (key, heading) => {
    const sent = []
    await publishSellerNote({
      getUtxos: async () => [{ txId: (++n).toString(16).padStart(2, '0').repeat(32), outputIndex: 0, satoshis: 50000, script: '' }],
      getUnspentByScriptHash: async () => [], broadcast: async (hex) => { sent.push(Tx.parse(hex)); return 'ok' }, registerPendingTx: () => {},
    }, key, FOENXYZ_COLLECTION, { heading, text: `${heading}, in its words.` })
    return sent[0]
  }
  const listedWith = async (notes) => {
    const all = new Map([...line, ...notes.map((t) => [t.txid(), t])])
    const at = new Map([[scriptHashOf(line.get(id('4')).outputs[0].script), [{ txId: id('4'), outputIndex: 0, satoshis: 1 }]]])
    for (const t of notes) at.set(scriptHashOf(t.outputs[1].script), [{ txId: t.txid(), outputIndex: 1, satoshis: 1, height: 0 }])
    const net = { ...provider, getFullAddressHistory: async () => [{ txId: id('4'), blockHeight: 0 }],
      getSourceTransaction: async (txid) => all.get(txid) ?? Promise.reject(new Error(`no transaction ${txid}`)),
      getUnspentByScriptHash: async (hash) => at.get(hash) ?? [] }
    console.log = () => {}
    try { return (await listEggs(net, toHex(SITE), { scanHeight: -1, scripts: [], proved: { [`${id('2')}:0`]: 1 } }, { collection: async () => collection })).eggs[0] }
    finally { console.log = log }
  }
  const byGiver = await noteBy(giver, "the giver's note"), byOwner = await noteBy(owner, "the owner's note")
  ok(line.get(id('4')).outputs.length === 4 && (await listedWith([byGiver, byOwner]))?.title === "the giver's note",
     "★★★ the egg the site holds, its sale carrying no note: listed with its giver's, read where the giver's 1 sat sits")
  ok((await listedWith([byOwner]))?.title === "the owner's note", "★★ …no note from its giver: its family's owner's")
  ok((await listedWith([]))?.title === collection.title, "…and no note at all: the collection's title, as before")
  void held
}

console.log(`\n${fail === 0 ? '✅' : '⚠'}  ${pass} passed · ${fail} failed   [eggs · listed as editions are, their copies sold counted]`)
process.exit(fail === 0 ? 0 : 1)
