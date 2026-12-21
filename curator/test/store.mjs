// Big Red — © 2026 sun-dive — Licensed under the Business Source License 1.1 (see LICENSE).
// The curator never reads again what a confirmed transaction gave it, and saves nothing from one still waiting. Two
// runs over one store, with every request counted by a stand-in for the two services.
//
//   node test/store.mjs
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store, CuratorProvider } from '../store.mjs'
import { ChainHttp, useTransport, Tx, toHex } from '../pharlap2.mjs'

let pass = 0, fail = 0
const ok = (c, w) => { c ? pass++ : (fail++, console.log(`  ✗ ${w}`)) }

const BB = 'https://bananablocks.com/api/v1'
const WOC = 'https://api.whatsonchain.com/v1/bsv/main'
const resp = (body, status = 200) => ({
  ok: status >= 200 && status < 300, status, body: null,
  headers: { get: (k) => (k.toLowerCase() === 'content-length' && typeof body === 'string' ? String(body.length) : null) },
  json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
})

const txOf = (...scripts) => new Tx(1, [], scripts.map((s, i) => ({ value: i + 1, script: Uint8Array.from(s) })), 0)
const mined = txOf([0x51], [0x52, 0x53])
const waiting = txOf([0x54])
const big = txOf([0x6a, ...new Array(600).fill(0x41)], [0x55])
const chain = {
  txs: new Map([[mined.txid(), mined], [waiting.txid(), waiting], [big.txid(), big]]),
  blocks: new Map([[mined.txid(), 900001], [big.txid(), 900002]]),
  history: [{ tx_hash: mined.txid(), height: 900001 }, { tx_hash: waiting.txid(), height: 0 }],
  bananaMissing: new Set(),
  wocSilent: false,
}

let requests = []
function route(url) {
  requests.push(url)
  const bananaWoc = url.startsWith(`${BB}/bsv/main`)
  if (url.startsWith(WOC) && chain.wocSilent) return resp('busy', 503)
  const path = url.replace(`${BB}/bsv/main`, '').replace(WOC, '').replace(BB, '')
  let m
  if ((m = /^\/tx\/([0-9a-f]{64})\/hex$/.exec(path))) return chain.txs.has(m[1]) ? resp(chain.txs.get(m[1]).hex()) : resp('', 404)
  if ((m = /^\/tx\/([0-9a-f]{64})\/out\/(\d+)\/hex$/.exec(path))) {
    if (bananaWoc && chain.bananaMissing.has(m[1])) return resp('{"error":"Transaction not found"}', 404)
    const tx = chain.txs.get(m[1])
    const o = tx?.outputs[Number(m[2])]
    if (o) return resp(toHex(o.script))
    if (tx == null) return resp('', 404)
    return bananaWoc ? resp('{"error":"Output index out of range"}', 404) : resp('<!DOCTYPE html> bad gateway', 502)
  }
  if ((m = /^\/tx\/([0-9a-f]{64})$/.exec(path)) && url.startsWith(BB) && !bananaWoc) {
    const h = chain.blocks.get(m[1])
    return chain.txs.has(m[1]) ? resp({ block_height: h ?? 0, block_time: h ? 1700000000 + h : 0, block_hash: h ? 'ab'.repeat(32) : null }) : resp({}, 404)
  }
  if ((m = /^\/address\/([^/]+)\/history$/.exec(path))) return resp(chain.history)
  return resp('', 404)
}
useTransport(new ChainHttp({ fetchImpl: async (url) => route(url), sleep: async () => {}, minGapMs: 0 }))

const dir = mkdtempSync(join(tmpdir(), 'curator-store-'))
const newRun = () => { requests = []; return new CuratorProvider('1Site', new Store(dir)) }
const endRun = (p) => p.store.flush()

try {
  // ── run 1 ──
  let p = newRun()
  await p.getAddressHistory(); await p.getAddressHistory()
  ok(requests.filter((u) => u.endsWith('/history')).length === 1, 'an address history is read once in a run, however many ask')

  requests = []
  ok((await p.getSourceTransaction(mined.txid())).txid() === mined.txid(), 'a confirmed transaction is read')
  ok(existsSync(join(dir, 'tx', `${mined.txid()}.hex`)), '★ a confirmed transaction is saved')
  ok(!requests.some((u) => /\/tx\/[0-9a-f]{64}$/.test(u)), 'its block came from the history already read, so no extra read')

  await p.getSourceTransaction(waiting.txid())
  ok(!existsSync(join(dir, 'tx', `${waiting.txid()}.hex`)), '★ a transaction still waiting is not saved')

  requests = []
  ok((await p.getTxConfirmation(big.txid()))?.blockHeight === 900002, "a transaction's block is read")
  await p.getTxConfirmation(waiting.txid()); await p.getTxConfirmation(waiting.txid())
  ok(!requests.some((u) => u.endsWith(waiting.txid())), 'a waiting transaction, asked about when it was read, is not asked about again in the run')

  requests = []
  const head = await p.getOutputScriptHead(big.txid(), 0, 8)
  ok(head === toHex(big.outputs[0].script.subarray(0, 8)), "an output's head is read")
  ok(requests.length === 1 && requests[0].startsWith(`${BB}/bsv/main`), '…with one request, BananaBlocks first')
  requests = []
  ok(await p.getOutputScriptHead(big.txid(), 5, 8) === null, 'an output past the last one reads as none')
  ok(requests.length === 1, "…on BananaBlocks' word that the index is out of range, with no second read (WhatsOnChain answers it with a 502)")
  ok(await p.getOutputScriptHexCapped(big.txid(), 0, 100) === 'oversized', 'an output over the cap reads as oversized')
  ok(await p.getOutputScriptHexCapped(big.txid(), 1, 100) === toHex(big.outputs[1].script), 'an output under the cap reads whole')

  // One service's gap is never saved as a fact: BananaBlocks says 404 while WhatsOnChain gives no answer.
  chain.bananaMissing.add(big.txid()); chain.wocSilent = true
  let threw = false
  requests = []
  try { await p.getOutputScriptHead(big.txid(), 0, 64) } catch { threw = true }
  ok(threw && requests.length === 2, '★ a 404 from one service with no answer from the other is an error, not a missing output')
  chain.bananaMissing.clear(); chain.wocSilent = false
  ok(await p.getOutputScriptHead(big.txid(), 0, 64) === toHex(big.outputs[0].script.subarray(0, 64)), '…and the next read finds the output')
  endRun(p)

  // ── run 2: nothing confirmed is read again ──
  p = newRun()
  ok((await p.getSourceTransaction(mined.txid())).txid() === mined.txid() && requests.length === 0, '★★★ a saved transaction is never read again')
  ok((await p.getTxConfirmation(big.txid()))?.blockHeight === 900002 && requests.length === 0, '★★★ a saved block is never read again')
  ok(await p.getOutputScriptHead(big.txid(), 0, 8) === head && requests.length === 0, '★★★ a saved head is never read again')
  ok(await p.getOutputScriptHead(big.txid(), 5, 8) === null && requests.length === 0, '★ a saved missing output is never read again')
  ok(await p.getOutputScriptHexCapped(big.txid(), 0, 50) === 'oversized' && requests.length === 0, 'a saved oversized output answers a smaller cap with no read')
  ok(await p.getOutputScriptHexCapped(big.txid(), 1, 100) === toHex(big.outputs[1].script) && requests.length === 0, 'a saved output is never read again')
  ok(await p.getOutputScriptHexCapped(mined.txid(), 1, 100) === toHex(mined.outputs[1].script) && requests.length === 0, 'a saved whole transaction answers for its outputs')
  ok(await p.getOutputScriptHead(mined.txid(), 0, 8) === toHex(mined.outputs[0].script) && requests.length === 0, '…and for their heads')

  await p.getSourceTransaction(waiting.txid())
  ok(requests.some((u) => u.endsWith(`${waiting.txid()}/hex`)), '★ a transaction that was waiting is read again')

  // Once mined, it is saved, and the run after reads nothing.
  chain.blocks.set(waiting.txid(), 900003)
  chain.history[1].height = 900003
  endRun(p)
  p = newRun()
  await p.getAddressHistory()
  await p.getSourceTransaction(waiting.txid())
  ok(existsSync(join(dir, 'tx', `${waiting.txid()}.hex`)), 'a transaction is saved once it is mined')
  endRun(p)
  p = newRun()
  await p.getSourceTransaction(waiting.txid())
  ok(requests.length === 0, '…and never read again')
} finally {
  rmSync(dir, { recursive: true, force: true })
}

console.log(`\n${fail === 0 ? '✅' : '⚠'}  ${pass} passed · ${fail} failed   [the store · confirmed data read once, waiting data never saved]`)
process.exit(fail === 0 ? 0 : 1)
