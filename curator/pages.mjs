// Big Red — © 2026 sun-dive — Licensed under the Business Source License 1.1 (see LICENSE).
// The site's static pages, written from the catalogue: two short links per listing (nft.sale/r/<code>), an indexable
// page per listing (/nft/<slug>/) and per hashtag (/tag/<slug>/), the site map and robots.txt.
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { readJson } from './store.mjs'

export const slugify = (s) => (s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'item')
export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))

// A short link's page: Open Graph and Twitter Card tags for the share preview, and a script that takes a visitor to
// the listing on the site itself (/?n=<slug>), root-relative so it keeps the host it was opened on. Only a landscape
// cover gets the wide card, which would crop a square or portrait one; the cover's real size is given either way.
function redirectHtml(dest, shortUrl, m) {
  const title = m.title || 'nft.sale listing'
  const desc = (m.description || '').replace(/\s+/g, ' ').trim().slice(0, 200)
  const landscape = m.w && m.h ? m.w / m.h >= 1.5 : false
  const card = m.image && landscape ? 'summary_large_image' : 'summary'
  const og = [
    '<meta property="og:type" content="website">',
    '<meta property="og:site_name" content="nft.sale">',
    `<meta property="og:title" content="${esc(title)}">`,
    desc ? `<meta property="og:description" content="${esc(desc)}">` : '',
    m.image ? `<meta property="og:image" content="${esc(m.image)}">` : '',
    m.image && m.w ? `<meta property="og:image:width" content="${m.w}">` : '',
    m.image && m.h ? `<meta property="og:image:height" content="${m.h}">` : '',
    `<meta property="og:url" content="${esc(shortUrl)}">`,
    `<meta name="twitter:card" content="${card}">`,
    `<meta name="twitter:title" content="${esc(title)}">`,
    desc ? `<meta name="twitter:description" content="${esc(desc)}">` : '',
    m.image ? `<meta name="twitter:image" content="${esc(m.image)}">` : '',
  ].join('')
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta name="robots" content="noindex"><title>${esc(title)} — nft.sale</title>${og}` +
    `<link rel="canonical" href="${esc(shortUrl)}">` +
    `<script>location.replace(${JSON.stringify(dest)})</script>` +
    `<style>body{font:16px system-ui,sans-serif;background:#0d1117;color:#c9d1d9;display:grid;place-items:center;height:100vh;margin:0}a{color:#58a6ff}</style>` +
    `</head><body><p>Taking you to “${esc(title)}” … <a href="${esc(dest)}">Continue →</a></p></body></html>\n`
}

// Each listing gets the first 8 hex of its collection id and a readable slug. A slug is given once and kept in
// r/links.json, so a pasted link still works after the title changes. Sets each entry's `slug`.
export function writeShortLinks({ bigred, siteUrl, out, imageDims }) {
  const LINKS = `${bigred}/r/links.json`
  const linksMap = readJson(LINKS, {})
  const usedSlugs = new Set(Object.values(linksMap).map((v) => v.slug))
  mkdirSync(`${bigred}/r`, { recursive: true })
  for (const entry of out) {
    const id = entry.collectionId
    const hex = id.slice(0, 8)
    let slug = linksMap[id]?.slug
    if (!slug) {
      const base = slugify(entry.title); slug = base
      for (let n = 2; usedSlugs.has(slug); n++) slug = `${base}-${n}`
      usedSlugs.add(slug); linksMap[id] = { slug, hex }
    }
    entry.slug = slug
    const dest = `/?n=${encodeURIComponent(slug)}`
    const coverDims = entry.cover ? imageDims(`${bigred}/${entry.cover}`) : null
    const meta = { title: entry.title, description: entry.description || '', image: entry.cover ? `${siteUrl}/${entry.cover}` : '', w: coverDims?.w, h: coverDims?.h }
    for (const code of [hex, slug]) {
      mkdirSync(`${bigred}/r/${code}`, { recursive: true })
      writeFileSync(`${bigred}/r/${code}/index.html`, redirectHtml(dest, `${siteUrl}/r/${code}`, meta))
    }
    console.log(`  ↳ /r/${hex}  /r/${slug}`)
  }
  writeFileSync(LINKS, JSON.stringify(linksMap, null, 2) + '\n')
}

const PAGE_VER = 2
const fnv = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) } return (h >>> 0).toString(16) }
const jsonLd = (o) => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`
const paras = (t) => esc(t).split(/\n{2,}/).map((p) => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('')
const clip = (t, n) => { const s = (t || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s }
const CSS = ':root{color-scheme:dark}*{box-sizing:border-box}body{font:17px/1.6 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#0d1117;color:#c9d1d9;margin:0}a{color:#58a6ff;text-decoration:none}a:hover{text-decoration:underline}header{padding:14px 20px;border-bottom:1px solid #21262d}header .home{font-weight:700;color:#e6edf3}main{max-width:720px;margin:0 auto;padding:22px 20px 64px}.crumb{font-size:14px;color:#8b949e;margin:2px 0 14px}h1{font-size:1.85rem;line-height:1.2;margin:.1em 0 .55em;color:#e6edf3;text-wrap:balance}img.cover{max-width:100%;height:auto;border-radius:10px;border:1px solid #21262d;display:block;margin:0 0 20px}.desc p{margin:0 0 1em}ul.tags{list-style:none;padding:0;margin:20px 0;display:flex;flex-wrap:wrap;gap:8px}ul.tags a{background:#161b22;border:1px solid #21262d;border-radius:999px;padding:4px 12px;font-size:14px;color:#79c0ff}.cta{margin:28px 0}.btn{display:inline-block;background:#238636;color:#fff;font-weight:600;padding:11px 20px;border-radius:8px}.btn:hover{background:#2ea043;text-decoration:none}.prov{margin-top:40px;padding-top:16px;border-top:1px solid #21262d;font-size:13px;color:#8b949e}.prov code{color:#79c0ff;word-break:break-all}ul.cards{list-style:none;padding:0;margin:22px 0;display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:16px}ul.cards a{display:block;color:#c9d1d9}ul.cards img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:8px;border:1px solid #21262d;background:#161b22}ul.cards span{display:block;font-size:14px;margin-top:6px}.lead{color:#8b949e}'
const head = (title, metaDesc, canonical, extra) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
  `<title>${esc(title)}</title><meta name="description" content="${esc(metaDesc)}"><link rel="canonical" href="${esc(canonical)}">` +
  extra + `<style>${CSS}</style></head><body>`

// The indexable pages: the whole description, hashtags as links, JSON-LD, each page its own canonical on nft.sale (so
// a mirror domain is not read as a copy), and a link to the live listing where a copy is bought. A page is written
// only when its content changes, it is missing, or it is refreshed by hand; a quiet run touches none.
export function writePages({ bigred, siteUrl, statePath, oldStatePath, out, forceRefresh, imageDims }) {
  const p = readJson(statePath, null) ?? readJson(oldStatePath, {})
  const ps = { listings: p.listings ?? {}, tags: p.tags ?? {} }
  const today = new Date().toISOString().slice(0, 10)

  const listingHtml = (e) => {
    const canonical = `${siteUrl}/nft/${e.slug}/`
    const coverAbs = e.cover ? `${siteUrl}/${e.cover}` : ''
    const dims = e.cover ? imageDims(`${bigred}/${e.cover}`) : null
    const landscape = dims ? dims.w / dims.h >= 1.5 : false
    const card = coverAbs && landscape ? 'summary_large_image' : 'summary'
    const ogDesc = clip(e.description, 200)
    const og = [
      '<meta property="og:type" content="article">', '<meta property="og:site_name" content="nft.sale">',
      `<meta property="og:title" content="${esc(e.title)}">`, ogDesc ? `<meta property="og:description" content="${esc(ogDesc)}">` : '',
      coverAbs ? `<meta property="og:image" content="${esc(coverAbs)}">` : '',
      coverAbs && dims ? `<meta property="og:image:width" content="${dims.w}">` : '',
      coverAbs && dims ? `<meta property="og:image:height" content="${dims.h}">` : '',
      `<meta property="og:url" content="${esc(canonical)}">`, `<meta name="twitter:card" content="${card}">`,
      `<meta name="twitter:title" content="${esc(e.title)}">`, ogDesc ? `<meta name="twitter:description" content="${esc(ogDesc)}">` : '',
      coverAbs ? `<meta name="twitter:image" content="${esc(coverAbs)}">` : '',
    ].join('')
    const ld = jsonLd({
      '@context': 'https://schema.org', '@type': 'CreativeWork', name: e.title, description: clip(e.description, 500) || undefined,
      image: coverAbs || undefined, url: canonical, identifier: e.collectionId,
      datePublished: e.issuedAt ? new Date(e.issuedAt * 1000).toISOString().slice(0, 10) : undefined,
      keywords: e.tags.length ? e.tags.join(', ') : undefined,
      isPartOf: { '@type': 'WebSite', name: 'nft.sale', url: siteUrl },
    })
    const imgTag = coverAbs ? `<img class="cover" src="${esc(coverAbs)}" alt="${esc(e.title)}"${dims ? ` width="${dims.w}" height="${dims.h}"` : ''} loading="eager">` : ''
    const tagList = e.tags.length ? `<ul class="tags">${e.tags.map((t) => `<li><a href="/tag/${slugify(t)}/">#${esc(t)}</a></li>`).join('')}</ul>` : ''
    return head(`${e.title} — nft.sale`, clip(e.description, 155), canonical, og + ld) +
      `<header><a class="home" href="/">⚡ nft.sale</a></header><main>` +
      `<nav class="crumb"><a href="/">nft.sale</a> › <span>${esc(e.title)}</span></nav>` +
      `<h1>${esc(e.title)}</h1>${imgTag}<div class="desc">${paras(e.description)}</div>${tagList}` +
      `<p class="cta"><a class="btn" href="/?n=${encodeURIComponent(e.slug)}">See it live &amp; get a copy →</a></p>` +
      `<footer class="prov">Owned, not claimed — provenance recorded on the BSV blockchain. Collection <code>${esc(e.collectionId)}</code>. <a href="/">Browse more on nft.sale →</a></footer>` +
      `</main></body></html>\n`
  }

  const tagHtml = (tag, members) => {
    const tslug = slugify(tag)
    const canonical = `${siteUrl}/tag/${tslug}/`
    const n = members.length, plural = n === 1 ? '' : 's'
    const ld = jsonLd({
      '@context': 'https://schema.org', '@type': 'CollectionPage', name: `#${tag} — nft.sale`, url: canonical,
      about: tag, isPartOf: { '@type': 'WebSite', name: 'nft.sale', url: siteUrl },
      mainEntity: { '@type': 'ItemList', numberOfItems: n, itemListElement: members.map((m, i) => ({ '@type': 'ListItem', position: i + 1, url: `${siteUrl}/nft/${m.slug}/`, name: m.title })) },
    })
    const cards = members.map((m) => `<li><a href="/nft/${m.slug}/">${m.cover ? `<img src="${esc(siteUrl + '/' + m.cover)}" alt="${esc(m.title)}" loading="lazy">` : ''}<span>${esc(m.title)}</span></a></li>`).join('')
    return head(`#${tag} — NFTs on nft.sale`, `${n} NFT${plural} tagged #${tag} on nft.sale — owned, not claimed.`, canonical,
      `<meta property="og:type" content="website"><meta property="og:title" content="#${esc(tag)} — nft.sale"><meta property="og:url" content="${esc(canonical)}">` + ld) +
      `<header><a class="home" href="/">⚡ nft.sale</a></header><main>` +
      `<nav class="crumb"><a href="/">nft.sale</a> › <span>#${esc(tag)}</span></nav>` +
      `<h1>#${esc(tag)}</h1><p class="lead">${n} listing${plural} tagged <strong>#${esc(tag)}</strong>.</p>` +
      `<ul class="cards">${cards}</ul><p><a href="/">← Browse all on nft.sale</a></p></main></body></html>\n`
  }

  mkdirSync(`${bigred}/nft`, { recursive: true }); mkdirSync(`${bigred}/tag`, { recursive: true })
  const pageEntries = out.filter((e) => e.slug)
  const tagMap = new Map()
  let wrote = 0

  for (const e of pageEntries) {
    const slug = e.slug, tags = e.tags ?? []
    for (const t of tags) { const a = tagMap.get(t) ?? []; a.push({ slug, title: e.title, cover: e.cover }); tagMap.set(t, a) }
    const sig = fnv(JSON.stringify([PAGE_VER, e.title, e.description, tags, e.cover, slug, e.issuedAt ?? 0]))
    const st = ps.listings[e.collectionId]
    if (st && st.slug !== slug) { try { rmSync(`${bigred}/nft/${st.slug}`, { recursive: true, force: true }) } catch { } }
    const path = `${bigred}/nft/${slug}/index.html`
    if (!st || st.hash !== sig || st.slug !== slug || !existsSync(path) || forceRefresh.has(e.collectionId)) {
      mkdirSync(`${bigred}/nft/${slug}`, { recursive: true })
      writeFileSync(path, listingHtml({ ...e, tags, slug }))
      ps.listings[e.collectionId] = { hash: sig, lastmod: today, slug }; wrote++
      console.log(`  ✎ /nft/${slug}/`)
    }
  }
  const liveIds = new Set(pageEntries.map((e) => e.collectionId))
  for (const [id, st] of Object.entries(ps.listings)) {
    if (liveIds.has(id)) continue
    try { rmSync(`${bigred}/nft/${st.slug}`, { recursive: true, force: true }) } catch { }
    delete ps.listings[id]; console.log(`  ✗ removed /nft/${st.slug}/`)
  }

  const liveTagSlugs = new Set()
  for (const [tag, membersRaw] of tagMap) {
    const tslug = slugify(tag); liveTagSlugs.add(tslug)
    const members = membersRaw.slice().sort((a, b) => a.title.localeCompare(b.title))
    const sig = fnv(JSON.stringify([PAGE_VER, tag, members.map((m) => [m.slug, m.title, m.cover])]))
    const st = ps.tags[tslug]
    const path = `${bigred}/tag/${tslug}/index.html`
    if (!st || st.hash !== sig || !existsSync(path)) {
      mkdirSync(`${bigred}/tag/${tslug}`, { recursive: true })
      writeFileSync(path, tagHtml(tag, members)); ps.tags[tslug] = { hash: sig, lastmod: today }; wrote++
      console.log(`  ✎ /tag/${tslug}/`)
    }
  }
  for (const [tslug] of Object.entries(ps.tags)) {
    if (liveTagSlugs.has(tslug)) continue
    try { rmSync(`${bigred}/tag/${tslug}`, { recursive: true, force: true }) } catch { }
    delete ps.tags[tslug]; console.log(`  ✗ removed /tag/${tslug}/`)
  }

  // Rewritten only when their content changes; a robots.txt of the site's own keeps its rules and gains the site map.
  const writeIfChanged = (path, content) => { let cur = ''; try { cur = readFileSync(path, 'utf8') } catch { } if (cur !== content) { writeFileSync(path, content); return true } return false }
  const urls = [`  <url><loc>${siteUrl}/</loc><changefreq>daily</changefreq></url>`]
    .concat(pageEntries.map((e) => `  <url><loc>${siteUrl}/nft/${e.slug}/</loc><lastmod>${ps.listings[e.collectionId]?.lastmod ?? today}</lastmod></url>`))
    .concat([...liveTagSlugs].sort().map((ts) => `  <url><loc>${siteUrl}/tag/${ts}/</loc><lastmod>${ps.tags[ts]?.lastmod ?? today}</lastmod></url>`))
  const smChanged = writeIfChanged(`${bigred}/sitemap.xml`, `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`)
  const robotsPath = `${bigred}/robots.txt`
  let robots = ''; try { robots = readFileSync(robotsPath, 'utf8') } catch { }
  if (!robots.trim()) writeFileSync(robotsPath, `User-agent: *\nAllow: /\n\nSitemap: ${siteUrl}/sitemap.xml\n`)
  else if (!/^\s*Sitemap:/im.test(robots)) writeFileSync(robotsPath, robots.replace(/\s*$/, '') + `\n\nSitemap: ${siteUrl}/sitemap.xml\n`)
  writeFileSync(statePath, JSON.stringify(ps, null, 2) + '\n')
  console.log(`SEO pages: ${wrote} written · ${pageEntries.length} listing(s) · ${liveTagSlugs.size} tag hub(s)${smChanged ? ' · sitemap updated' : ''}`)
}
