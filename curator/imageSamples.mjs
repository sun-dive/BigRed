// Big Red — © 2026 sun-dive — Licensed under the Business Source License 1.1 (see LICENSE).
// Low-resolution sample images, made by the host's own image tool in a separate process, so the work stays off the
// curator's memory. From one source image it writes two WebP files: one watermarked with the site's domain (for
// crawlers and share cards) and one clean (the page's own mockup preview). Whichever tool the host has is used:
// ImageMagick, GraphicsMagick, PHP with Imagick, or PHP with GD.
import { spawnSync } from 'node:child_process'
import { writeFileSync, unlinkSync, mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// ImageMagick and GraphicsMagick need a font file named, or text may draw as empty boxes. The first one present wins;
// with none, the watermark is left off and the clean image is still made.
const FONT_CANDIDATES = [
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/TTF/DejaVuSans.ttf',
  '/usr/share/fonts/dejavu/DejaVuSans.ttf', '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
  '/usr/share/fonts/liberation/LiberationSans-Regular.ttf', '/usr/share/fonts/liberation-sans/LiberationSans-Regular.ttf',
  '/usr/share/fonts/gnu-free/FreeSans.ttf', '/usr/share/fonts/truetype/freefont/FreeSans.ttf',
]
let font
function usableFont() {
  if (font !== undefined) return font
  for (const p of FONT_CANDIDATES) if (existsSync(p)) return (font = p)
  return (font = null)
}

let backend
// The first image tool this host has ({ kind, cmd }), or null.
export function imageBackend() {
  if (backend !== undefined) return backend
  for (const cmd of ['magick', 'convert']) if (probe(cmd, ['-version'])) return (backend = { kind: 'im', cmd })
  if (probe('gm', ['-version'])) return (backend = { kind: 'gm', cmd: 'gm' })
  if (probe('php', ['-r', 'exit(extension_loaded("imagick")?0:1);'])) return (backend = { kind: 'phpimagick', cmd: 'php' })
  if (probe('php', ['-r', 'exit(extension_loaded("gd")?0:1);'])) return (backend = { kind: 'phpgd', cmd: 'php' })
  return (backend = null)
}
function probe(cmd, args) {
  try { return spawnSync(cmd, args, { stdio: 'ignore', timeout: 5000 }).status === 0 } catch { return false }
}
function run(cmd, args) {
  try { return spawnSync(cmd, args, { stdio: 'ignore', timeout: 30000 }).status === 0 } catch { return false }
}

// Writes the watermarked (`wmOut`) and clean (`cleanOut`) samples under `outDir`, never larger than `maxDim` on the
// long edge. The source goes to a temporary file, removed afterwards. false when no image tool is present.
export function makeSamples(srcBytes, outDir, wmOut, cleanOut, opts) {
  const be = imageBackend()
  if (be == null) return false
  const max = opts.maxDim ?? 800
  const q = opts.quality ?? 82
  const dir = mkdtempSync(join(tmpdir(), 'mkb-'))
  const src = join(dir, 'src')
  try {
    writeFileSync(src, Buffer.from(srcBytes))
    const clean = join(outDir, cleanOut)
    const wm = join(outDir, wmOut)
    if (be.kind === 'phpimagick') return phpScript(be.cmd, PHP_IMAGICK, src, clean, wm, max, q, opts.domain)
    if (be.kind === 'phpgd') return phpScript(be.cmd, PHP_GD, src, clean, wm, max, q, opts.domain)
    return convertClean(be, src, clean, max, q) && convertWatermark(be, src, wm, max, q, opts.domain)
  } catch { return false }
  finally { try { rmSync(dir, { recursive: true, force: true }) } catch { } }
}

function imArgs(be, args) {
  return be.kind === 'gm' ? { cmd: be.cmd, args: ['convert', ...args] } : { cmd: be.cmd, args }
}
function convertClean(be, src, out, max, q) {
  const { cmd, args } = imArgs(be, [src, '-resize', `${max}x${max}>`, '-quality', String(q), out])
  return run(cmd, args)
}
// A solid tag in the corner and a faint one in the middle. With no usable font, the clean image stands in.
function convertWatermark(be, src, out, max, q, domain) {
  const f = usableFont()
  if (!f) return convertClean(be, src, out, max, q)
  const small = String(Math.max(11, Math.round(max * 0.045)))
  const big = String(Math.max(20, Math.round(max * 0.11)))
  const { cmd, args } = imArgs(be, [
    src, '-resize', `${max}x${max}>`, '-font', f,
    '-gravity', 'SouthEast', '-fill', '#ffffffa6', '-pointsize', small, '-draw', `text 10,8 "${domain}"`,
    '-gravity', 'Center', '-fill', '#ffffff2b', '-pointsize', big, '-draw', `text 0,0 "${domain}"`,
    '-quality', String(q), out,
  ])
  return run(cmd, args)
}

// An image's pixel size, from its first frame only: an animated WebP otherwise reports one size per frame.
function imageDims(be, path) {
  const cmd = be.kind === 'gm' ? 'gm' : be.cmd === 'magick' ? 'magick' : 'identify'
  const args = (be.kind === 'gm' || be.cmd === 'magick' ? ['identify'] : []).concat(['-format', '%w %h', `${path}[0]`])
  try {
    const r = spawnSync(cmd, args, { timeout: 10000, encoding: 'utf8' })
    const m = /(\d+)\s+(\d+)/.exec(r.stdout || '')
    return m ? { w: +m[1], h: +m[2] } : null
  } catch { return null }
}

// An image file's pixel size, for honest og:image sizes on the share pages; null with no image tool.
export function fileImageDims(path) {
  const be = imageBackend()
  return be == null ? null : imageDims(be, path)
}

// A fabric contour map from the source's print region: the region cropped, made gray, then high-passed so local folds
// sit around mid-gray. The page offsets the design by it so the print follows the fabric. ImageMagick or
// GraphicsMagick only; false otherwise, and the mockup is drawn flat. `box` is the print region as fractions of the
// image: its centre (cx, cy), its width (wFrac) and its aspect.
export function deriveContourMap(srcBytes, outDir, outPath, box) {
  const be = imageBackend()
  if (be == null || (be.kind !== 'im' && be.kind !== 'gm')) return false
  const dir = mkdtempSync(join(tmpdir(), 'mkbc-'))
  const src = join(dir, 'src')
  try {
    writeFileSync(src, Buffer.from(srcBytes))
    const dims = imageDims(be, src)
    if (dims == null) return false
    const cw = Math.max(1, Math.round(box.wFrac * dims.w))
    const ch = Math.max(1, Math.round(cw / box.aspect))
    const cx = Math.round(box.cx * dims.w - cw / 2), cy = Math.round(box.cy * dims.h - ch / 2)
    const sigma = Math.max(4, Math.round(cw * 0.03))
    const geom = `${cw}x${ch}+${cx}+${cy}`
    const args = [src, '-crop', geom, '+repage', '-colorspace', 'Gray',
      '(', '+clone', '-blur', `0x${sigma}`, ')',
      '-compose', 'mathematics', '-define', 'compose:args=0,-1,1,0.5', '-composite',
      '-normalize', join(outDir, outPath)]
    return run(be.cmd, be.kind === 'gm' ? ['convert', ...args] : args)
  } catch { return false }
  finally { try { rmSync(dir, { recursive: true, force: true }) } catch { } }
}

// Both PHP scripts take <in> <clean-out> <wm-out> <maxDim> <quality> <domain>. The clean image is required; the
// watermark falls back to a copy of it, so a cover always results.
function phpScript(php, script, src, clean, wm, max, q, domain) {
  const dir = mkdtempSync(join(tmpdir(), 'mkbphp-'))
  const file = join(dir, 's.php')
  try {
    writeFileSync(file, `<?php\n${script}\n`)
    return run(php, [file, src, clean, wm, String(max), String(q), domain])
  } catch { return false }
  finally { try { unlinkSync(file); rmSync(dir, { recursive: true, force: true }) } catch { } }
}

// GD: scale, write the clean WebP, then stamp the domain in GD's built-in font, which needs no font file.
const PHP_GD = `
$src=$argv[1];$clean=$argv[2];$wm=$argv[3];$max=(int)$argv[4];$q=(int)$argv[5];$dom=$argv[6];
if(!function_exists('imagewebp')){exit(2);}
$d=file_get_contents($src);$im=@imagecreatefromstring($d);if(!$im){exit(1);}
$w=imagesx($im);$h=imagesy($im);$s=min(1,$max/max($w,$h));$nw=max(1,(int)round($w*$s));$nh=max(1,(int)round($h*$s));
$r=imagescale($im,$nw,$nh);if(!$r){$r=$im;}
imagewebp($r,$clean,$q);
$c=imagecolorallocatealpha($r,255,255,255,40);imagestring($r,5,$nw-strlen($dom)*9-10,$nh-20,$dom,$c);
$f=imagecolorallocatealpha($r,255,255,255,100);imagestring($r,5,(int)($nw/2-strlen($dom)*4.5),(int)($nh/2-8),$dom,$f);
imagewebp($r,$wm,$q);exit(0);`.trim()

// Imagick: the clean image always; the watermark needs a font, so a failure copies the clean one instead.
const PHP_IMAGICK = `
$src=$argv[1];$clean=$argv[2];$wm=$argv[3];$max=(int)$argv[4];$q=(int)$argv[5];$dom=$argv[6];
try{$im=new Imagick($src);$im->setImageFormat('webp');$im->resizeImage($max,$max,Imagick::FILTER_LANCZOS,1,true);
$im->setImageCompressionQuality($q);$im->writeImage($clean);}catch(Exception $e){exit(1);}
try{$w=$im->getImageWidth();
$d=new ImagickDraw();$d->setFillColor(new ImagickPixel('rgba(255,255,255,0.65)'));$d->setFontSize(max(11,(int)round($w*0.045)));$d->setGravity(Imagick::GRAVITY_SOUTHEAST);$im->annotateImage($d,10,8,0,$dom);
$d2=new ImagickDraw();$d2->setFillColor(new ImagickPixel('rgba(255,255,255,0.17)'));$d2->setFontSize(max(20,(int)round($w*0.11)));$d2->setGravity(Imagick::GRAVITY_CENTER);$im->annotateImage($d2,0,0,0,$dom);
$im->writeImage($wm);}catch(Exception $e){@copy($clean,$wm);}
exit(0);`.trim()
