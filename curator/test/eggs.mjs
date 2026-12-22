// Big Red — © 2026 sun-dive — Licensed under the Business Source License 1.1 (see LICENSE).
// An egg's listing, shaped as an edition's (eggs.mjs, eggListing): its title, description and tags from the cover note
// it came with, otherwise the genesis collection's; the collection's covers; its price, bond, generation and checkout.
//
//   node test/eggs.mjs
import { eggListing, EGG_CHECKOUT } from '../eggs.mjs'
import { FOENXYZ_COLLECTION, FOENXYZ_GENESIS } from '../pharlap2.mjs'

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

console.log(`\n${fail === 0 ? '✅' : '⚠'}  ${pass} passed · ${fail} failed   [eggs · listed as editions are]`)
process.exit(fail === 0 ? 0 : 1)
