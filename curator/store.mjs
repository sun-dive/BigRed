// Big Red — © 2026 sun-dive — Licensed under the Business Source License 1.1 (see LICENSE).
// What the curator has read from the chain, kept on the server so it is never read again: each transaction, the block
// it is in, and each output read on its own. Only data from a transaction already in a block is saved; one still
// waiting may never be mined, so its data is held for this run only. A read that does go out passes through Phar Lap
// 2's one queue, BananaBlocks first and WhatsOnChain when it gives no answer.
import { readFileSync, existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { WalletProvider, queuedFetch, WOC_MAIN, BANANA_MAIN, toHex } from './pharlap2.mjs'

export function readJson(path, fallback) {
  try { return JSON.parse(readFileSync(path, 'utf8')) } catch { return fallback }
}

// Written beside its final name, then renamed over it, so no reader ever sees half a file.
export function writeAtomic(path, data) {
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, data)
  renameSync(tmp, path)
}

const isTxId = (s) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s)

export class Store {
  constructor(dir) {
    this.dir = dir
    mkdirSync(join(dir, 'tx'), { recursive: true })
    mkdirSync(join(dir, 'out'), { recursive: true })
    this.blocksPath = join(dir, 'blocks.json')
    this.blocks = readJson(this.blocksPath, {})
    this.blocksChanged = false
  }

  txPath(txId) { return join(this.dir, 'tx', `${txId}.hex`) }
  hasTx(txId) { return isTxId(txId) && existsSync(this.txPath(txId)) }
  tx(txId) {
    if (!isTxId(txId)) return null
    try { return readFileSync(this.txPath(txId), 'utf8') } catch { return null }
  }
  saveTx(txId, hex) { if (isTxId(txId)) writeAtomic(this.txPath(txId), hex) }

  block(txId) { return this.blocks[txId] ?? null }
  saveBlock(txId, found) { this.blocks[txId] = found; this.blocksChanged = true }

  outPath(txId, index) { return join(this.dir, 'out', `${txId}.${index}.json`) }
  output(txId, index) { return isTxId(txId) ? readJson(this.outPath(txId, index), null) : null }
  saveOutput(txId, index, facts) {
    if (isTxId(txId)) writeAtomic(this.outPath(txId, index), JSON.stringify({ ...this.output(txId, index), ...facts }))
  }

  flush() {
    if (!this.blocksChanged) return
    writeAtomic(this.blocksPath, JSON.stringify(this.blocks))
    this.blocksChanged = false
  }
}

// Phar Lap 2's provider, reading the store before the network and saving what a confirmed transaction gave it.
export class CuratorProvider extends WalletProvider {
  constructor(address, store) {
    super(address)
    this.store = store
    this.heights = new Map()
    this.waiting = new Set()
    this.thisRun = new Map()
  }

  // An answer that changes between runs (an address's history or coins) is asked for once in a run, then shared.
  once(key, read) {
    if (!this.thisRun.has(key)) this.thisRun.set(key, read().catch((e) => { this.thisRun.delete(key); throw e }))
    return this.thisRun.get(key).then((rows) => (Array.isArray(rows) ? rows.slice() : rows))
  }

  heard(rows) {
    for (const r of rows) if (r.blockHeight > 0) this.heights.set(r.txId, r.blockHeight)
    return rows
  }

  getUtxos() { return this.once('coins', () => super.getUtxos()) }
  getAddressHistory(address = this.getAddress()) {
    return this.once(`history ${address}`, () => super.getAddressHistory(address).then((r) => this.heard(r)))
  }
  getFullAddressHistory(address = this.getAddress()) {
    return this.once(`full history ${address}`, () => super.getFullAddressHistory(address).then((r) => this.heard(r)))
  }
  getRecentTxIdsForAddress(address) { return this.once(`recent ${address}`, () => super.getRecentTxIdsForAddress(address)) }

  async getMerkleProof(txId) {
    const proof = await super.getMerkleProof(txId)
    if (proof?.blockHeight > 0) this.heights.set(txId, proof.blockHeight)
    return proof
  }

  async getTxConfirmation(txId) {
    const saved = this.store.block(txId)
    if (saved != null) return saved
    if (this.waiting.has(txId)) return null
    const found = await super.getTxConfirmation(txId)
    if (found?.blockHeight > 0) this.store.saveBlock(txId, found)
    else this.waiting.add(txId)
    return found
  }

  async inBlock(txId) {
    if (this.store.block(txId) != null || this.heights.has(txId)) return true
    const found = await this.getTxConfirmation(txId).catch(() => null)
    return found?.blockHeight > 0
  }

  async getRawTransaction(txId) {
    const held = this.txCache.get(txId)
    if (held) return held
    const saved = this.store.tx(txId)
    if (saved != null) { this.txCache.set(txId, saved); return saved }
    const hex = await super.getRawTransaction(txId)
    if (await this.inBlock(txId)) this.store.saveTx(txId, hex)
    return hex
  }

  // The parsed transaction when this run or the store already has it whole, so its outputs need no read at all.
  async whole(txId) {
    if (this.parsedTxCache.has(txId) || this.txCache.has(txId) || this.store.hasTx(txId)) return this.getSourceTransaction(txId)
    return null
  }

  async getOutputScriptHexCapped(txId, index, maxBytes = 512 * 1024) {
    const tx = await this.whole(txId)
    if (tx != null) {
      const o = tx.outputs[index]
      const hex = o == null ? '' : toHex(o.script)
      return hex === '' ? null : hex.length > maxBytes * 2 ? 'oversized' : hex
    }
    const saved = this.store.output(txId, index)
    if (saved?.none) return null
    if (saved?.hex != null) return saved.hex.length > maxBytes * 2 ? 'oversized' : saved.hex
    if (saved?.over >= maxBytes) return 'oversized'
    const read = await super.getOutputScriptHexCapped(txId, index, maxBytes)
    if (read != null && await this.inBlock(txId)) this.store.saveOutput(txId, index, read === 'oversized' ? { over: maxBytes } : { hex: read })
    return read
  }

  // The first nBytes of an output's script, the rest never downloaded: enough to tell a collection's content file,
  // which can run to tens of megabytes, from its other outputs. null when the transaction has no such output.
  async getOutputScriptHead(txId, index, nBytes) {
    const tx = await this.whole(txId)
    if (tx != null) {
      const o = tx.outputs[index]
      return o == null ? null : toHex(o.script.subarray(0, nBytes))
    }
    const saved = this.store.output(txId, index)
    if (saved?.none) return null
    if (saved?.hex != null) return saved.hex.slice(0, nBytes * 2)
    if (saved?.head != null && saved.headBytes >= nBytes) return saved.head.slice(0, nBytes * 2)
    const head = await readHead(txId, index, nBytes)
    if (await this.inBlock(txId)) this.store.saveOutput(txId, index, head == null ? { none: true } : { head, headBytes: nBytes })
    return head
  }
}

const SERVICES = [`${BANANA_MAIN}/bsv/main`, WOC_MAIN]

// An output is called missing when a service that has the transaction says the index is out of range (BananaBlocks'
// 404 says so; WhatsOnChain answers the same question with a 502), or when both services answer 404. A bare 404 from
// one while the other gives no answer may be that service's gap, so it is never saved as a fact.
async function readHead(txId, index, nBytes) {
  let missing = 0
  for (const base of SERVICES) {
    let resp
    try { resp = await queuedFetch(`${base}/tx/${txId}/out/${index}/hex`) } catch { continue }
    if (resp.status === 404) {
      if (/out of range/i.test(await resp.text().catch(() => ''))) return null
      missing++; continue
    }
    if (!resp.ok) { await drop(resp); continue }
    return (await firstChars(resp, nBytes * 2)).trim().slice(0, nBytes * 2)
  }
  if (missing === SERVICES.length) return null
  throw new Error(`no service answered for output ${index} of ${txId.slice(0, 12)}…`)
}

async function firstChars(resp, n) {
  const reader = resp.body?.getReader()
  if (reader == null) return (await resp.text()).slice(0, n)
  const dec = new TextDecoder()
  let text = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    text += dec.decode(value, { stream: true })
    if (text.length >= n) { await reader.cancel().catch(() => {}); break }
  }
  return text
}

async function drop(resp) {
  try { await resp.body?.cancel() } catch { }
}
