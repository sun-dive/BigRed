// Big Red — © 2026 sun-dive — Licensed under the Business Source License 1.1 (see LICENSE).
// Every read the curator makes goes through Phar Lap 2's one queue: no other fetch, request or socket in its own code.
// A planted direct fetch is shown to be caught, so a pass means something.
//
//   node test/one-queue.mjs
import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
let pass = 0, fail = 0
const ok = (c, w) => { c ? pass++ : (fail++, console.log(`  ✗ ${w}`)) }

const files = readdirSync(ROOT).filter((f) => f.endsWith('.mjs'))
const NETWORK = /(?<![\w$])fetch\s*\(|XMLHttpRequest|new\s+WebSocket|new\s+EventSource|sendBeacon|node:https?['"]|node:net['"]|undici/
const found = []
for (const f of files) {
  readFileSync(join(ROOT, f), 'utf8').split('\n').forEach((line, i) => { if (NETWORK.test(line)) found.push(`${f}:${i + 1}: ${line.trim().slice(0, 110)}`) })
}
ok(found.length === 0, `★★★ no read skips the queue${found.length ? `:\n    ${found.join('\n    ')}` : ''}`)
ok(['curate.mjs', 'store.mjs', 'tx1.mjs', 'pages.mjs', 'imageSamples.mjs', 'pharlap2.mjs', 'eggs.mjs', 'editions.mjs'].every((f) => files.includes(f)), `every file the curator runs was read (${files.length})`)
ok(NETWORK.test('const r = await fetch(url)') && NETWORK.test("import https from 'node:https'") && NETWORK.test('new WebSocket(url)') &&
   !NETWORK.test('resp = await queuedFetch(url)') && !NETWORK.test('const send = globalThis.fetch.bind(globalThis)'),
   "⛔ the check sees a direct fetch, and passes the queue's own")

console.log(`\n${fail === 0 ? '✅' : '⚠'}  ${pass} passed · ${fail} failed   [one queue · no read the curator makes skips it]`)
process.exit(fail === 0 ? 0 : 1)
