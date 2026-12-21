// Big Red — © 2026 sun-dive — Licensed under the Business Source License 1.1 (see LICENSE).
// A collection's first transaction, read without its content file. The file can run to tens of megabytes, while a
// listing needs only the template, the storefront (title, description, covers) and the mockup record beside them.
import { Tx, fromHex, RECORD_FILE, P_PREFIX, ALBUM_MIME, BMF_MIME } from './pharlap2.mjs'

const HEAD_BYTES = 320
const MAX_OUTPUTS = 8
export const STOREFRONT_CAP = 8 * 1024 * 1024

// A mint writes every record before its change output, a plain P2PKH, so the read ends there.
const isChange = (head) => head.length === 50 && head.startsWith('76a914') && head.endsWith('88ac')

// Each output's head says whether it is the content file, and only the others are read whole. The output sizes vary
// with the content (an agent has a large storefront and a small file, music the reverse), so the head is the test,
// never the size.
export async function readLightTx1(provider, id) {
  const tx = new Tx(1, [], [], 0)
  for (let i = 0; i < MAX_OUTPUTS; i++) {
    let head
    try { head = await provider.getOutputScriptHead(id, i, HEAD_BYTES) } catch { break }
    if (head == null || isChange(head)) break
    if (head.length >= 72) {
      const c = readScriptChunks(Buffer.from(head, 'hex'), 6)
      const rt = c.length >= 6 && c[1].op === 0xac ? chunkField(c[4]) : null
      if (rt != null && rt.length === 1 && rt[0] === RECORD_FILE) continue
    }
    let hex
    try { hex = await provider.getOutputScriptHexCapped(id, i, STOREFRONT_CAP) } catch { continue }
    if (hex === 'oversized' || hex == null || hex === '') continue
    tx.outputs.push({ value: 0, script: fromHex(hex) })
  }
  return tx
}

// The content's MIME type and file name, from the head of the content file: `<pubkey> OP_CHECKSIG P version 0x03
// mimeType fileName fileBytes…`.
export async function contentTypeFromTx1(provider, id) {
  for (let i = 0; i < MAX_OUTPUTS; i++) {
    let hex
    try { hex = await provider.getOutputScriptHead(id, i, HEAD_BYTES) } catch { break }
    if (hex == null) break
    if (hex.length < 72) continue
    const c = readScriptChunks(Buffer.from(hex, 'hex'), 7)
    if (c.length < 6 || c[1].op !== 0xac) continue
    const f0 = chunkField(c[2]); const f2 = chunkField(c[4]); const f3 = chunkField(c[5])
    if (f0 == null || f2 == null || f3 == null) continue
    if (f0.length === 1 && f0[0] === P_PREFIX[0] && f2.length === 1 && f2[0] === RECORD_FILE) {
      const fn = c.length > 6 ? chunkField(c[6]) : null
      return { mime: Buffer.from(f3).toString('utf8'), fileName: fn ? Buffer.from(fn).toString('utf8') : null }
    }
  }
  return null
}

// The catalogue's content buckets, as Phar Lap's My NFTs groups them, plus BMC. undefined when the type is not known
// yet, so a later run can try again.
export function contentCategory(mime, fileName) {
  const fn = (fileName ?? '').toLowerCase()
  const m = (mime ?? '').toLowerCase()
  if (/\.(bmc|bmf)$/.test(fn) || m === BMF_MIME || m === 'application/vnd.blockmedia+json') return 'bmc'
  if (mime == null) return undefined
  if (m === ALBUM_MIME) return 'audio'
  if (m.startsWith('image/')) return 'image'
  if (m.startsWith('audio/')) return 'audio'
  if (m.startsWith('video/')) return 'video'
  if (m.startsWith('text/')) return 'text'
  if (m === 'application/pdf' || m.includes('msword') || m.includes('officedocument') || m.includes('ms-excel') ||
      m.includes('ms-powerpoint') || m.includes('opendocument') || m === 'application/rtf' || m === 'application/epub+zip') return 'document'
  if (m === 'application/json' || m === 'application/xml' || m.endsWith('+xml')) return 'text'
  if (m === 'application/zip' || m === 'application/gzip' || m === 'application/x-tar' || m.includes('compressed') ||
      m.includes('7z') || m.includes('rar') || m === 'application/x-bzip2') return 'archive'
  return 'other'
}

// An image's file extension, SVG and GIF included, so the server sends each cover with its own type.
export function imgExt(mime) {
  const m = (mime || '').toLowerCase()
  return m.includes('svg') ? 'svg' : m.includes('webp') ? 'webp' : m.includes('png') ? 'png' : m.includes('gif') ? 'gif' : 'jpg'
}

// Up to `max` pushes from the start of a script, stopping where a truncated head runs out.
function readScriptChunks(bytes, max) {
  const chunks = []
  let i = 0
  while (i < bytes.length && chunks.length < max) {
    const op = bytes[i++]
    let n = -1
    if (op >= 0x01 && op <= 0x4b) n = op
    else if (op === 0x4c) { if (i + 1 > bytes.length) break; n = bytes[i]; i += 1 }
    else if (op === 0x4d) { if (i + 2 > bytes.length) break; n = bytes[i] | (bytes[i + 1] << 8); i += 2 }
    else if (op === 0x4e) { if (i + 4 > bytes.length) break; n = bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] * 0x1000000); i += 4 }
    let data = null
    if (n >= 0) { if (i + n > bytes.length) break; data = bytes.subarray(i, i + n); i += n }
    chunks.push({ op, data })
  }
  return chunks
}

// A push as its field bytes (OP_0 is [0], OP_1..16 are [n], OP_1NEGATE is [0x81]); null when it is not a push.
function chunkField(c) {
  if (c.data != null) return [...c.data]
  if (c.op === 0x00) return [0]
  if (c.op >= 0x51 && c.op <= 0x60) return [c.op - 0x50]
  if (c.op === 0x4f) return [0x81]
  return null
}
