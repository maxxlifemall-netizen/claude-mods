import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

const stats = atom(
  { plugin: 'image-shrink', key: 'stats' } as const,
  { count: 0, savedBytes: 0, last: null },
  { shape: 'stats-1' },
)

type Settings = { isOn: boolean; maxPx: number; quality: number }
const DEFAULTS: Settings = { isOn: true, maxPx: 1280, quality: 82 }
const IMAGE = /\.(png|jpe?g|webp|bmp|tiff?)$/i

type Tool = 'magick' | 'convert' | 'sips' | 'python'
let tool: Tool | null | undefined // undefined: not looked for yet
let outDir: string | undefined

const PY = `
import sys
from PIL import Image, ImageOps
src, dst, mx, q = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
im = Image.open(src)
w, h = im.size
print(w, h)
if max(w, h) > mx:
    im = ImageOps.exif_transpose(im)
    im.thumbnail((mx, mx), Image.LANCZOS)
    if im.mode in ("RGBA", "LA", "P"):
        im = im.convert("RGBA")
        bg = Image.new("RGB", im.size, (255, 255, 255))
        bg.paste(im, mask=im.split()[-1])
        im = bg
    else:
        im = im.convert("RGB")
    im.save(dst, "JPEG", quality=q, optimize=True)
`

async function settings($: EngineInterface): Promise<Settings> {
  const kept = (await $.store.get('settings')) as Partial<Settings> | undefined
  return { ...DEFAULTS, ...kept }
}

async function works($: EngineInterface, argv: string[]): Promise<boolean> {
  try {
    return (await $.process.run(argv, { timeoutMs: 10_000 })).exitCode === 0
  } catch {
    return false
  }
}

async function findTool($: EngineInterface): Promise<Tool | null> {
  if (tool !== undefined) return tool
  if (await works($, ['python3', '-c', 'import PIL'])) tool = 'python'
  else if (await works($, ['magick', '-version'])) tool = 'magick'
  else if (await works($, ['convert', '-version'])) tool = 'convert'
  else if (await works($, ['sips', '--help'])) tool = 'sips'
  else tool = null
  return tool
}

/** Writes a smaller copy to dst; resolves the original size in pixels. */
async function shrink(
  $: EngineInterface,
  t: Tool,
  src: string,
  dst: string,
  s: Settings,
): Promise<{ w: number; h: number } | null> {
  const dims = (out: string) => {
    const m = out.match(/(\d+)\D+(\d+)/)
    return m ? { w: Number(m[1]), h: Number(m[2]) } : null
  }
  const box = `${s.maxPx}x${s.maxPx}>`
  if (t === 'python') {
    const r = await $.process.run(['python3', '-c', PY, src, dst, String(s.maxPx), String(s.quality)])
    return r.exitCode === 0 ? dims(r.stdout) : null
  }
  if (t === 'magick' || t === 'convert') {
    const id = t === 'magick' ? ['magick', 'identify'] : ['identify']
    const r = await $.process.run([...id, '-format', '%w %h', `${src}[0]`])
    const d = r.exitCode === 0 ? dims(r.stdout) : null
    if (d === null || Math.max(d.w, d.h) <= s.maxPx) return d
    const c = await $.process.run([
      t, `${src}[0]`, '-auto-orient', '-resize', box,
      '-background', 'white', '-flatten', '-quality', String(s.quality), dst,
    ])
    return c.exitCode === 0 ? d : null
  }
  const r = await $.process.run(['sips', '-g', 'pixelWidth', '-g', 'pixelHeight', src])
  const w = r.stdout.match(/pixelWidth:\s*(\d+)/)
  const h = r.stdout.match(/pixelHeight:\s*(\d+)/)
  const d = w && h ? { w: Number(w[1]), h: Number(h[1]) } : null
  if (d === null || Math.max(d.w, d.h) <= s.maxPx) return d
  const c = await $.process.run([
    'sips', '-Z', String(s.maxPx), '-s', 'format', 'jpeg',
    '-s', 'formatOptions', String(s.quality), src, '--out', dst,
  ])
  return c.exitCode === 0 ? d : null
}

async function hash(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(bytes)].slice(0, 8).map(b => b.toString(16).padStart(2, '0')).join('')
}

function kb(n: number): string {
  return n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command.register({
      name: 'image-shrink',
      description: 'Image shrink: /image-shrink [on|off|<max px>|q <quality>]',
    })
    return started
  })

  on('command.run', { command: 'image-shrink' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    const s = await settings($)
    let next = s
    if (arg === 'on' || arg === 'off') next = { ...s, isOn: arg === 'on' }
    else if (/^\d+$/.test(arg)) next = { ...s, maxPx: Math.max(256, Math.min(4096, Number(arg))) }
    else if (/^q\s*\d+$/.test(arg)) next = { ...s, quality: Math.max(30, Math.min(95, Number(arg.replace(/\D/g, '')))) }
    else if (arg !== '' && arg !== 'status') {
      return { text: 'Usage: /image-shrink [on|off|<max px, e.g. 1024>|q <jpeg quality 30-95>]' }
    }
    if (next !== s) await $.store.set('settings', next)
    const st = await read($, stats)
    const t = await findTool($)
    return {
      text: [
        `Image shrink: ${next.isOn ? 'on' : 'off'}, longest side ≤ ${next.maxPx}px, JPEG quality ${next.quality}.`,
        `Resizer: ${t ?? 'none found (install Pillow: pip install pillow, or ImageMagick)'}.`,
        `This session: ${st.count} image(s) shrunk, ${kb(st.savedBytes)} saved.`,
      ].join('\n'),
    }
  })

  on('tool.call', { tool: 'Read' }, async ($, e, next) => {
    if (!IMAGE.test(e.file_path)) return next(e)
    const s = await settings($)
    if (!s.isOn) return next(e)
    const t = await findTool($)
    if (t === null) return next(e)

    const stat = await $.fs.stat(e.file_path, { resolve: true })
    if (stat.kind !== 'file') return next(e)
    if (outDir === undefined) {
      const env = await $.process.hookEnv()
      outDir = `${env.CLAUDE_PLUGIN_DATA ?? '/tmp'}/shrunk`
      await $.process.run(['mkdir', '-p', outDir])
    }
    const key = await hash(`${e.file_path}|${stat.size}|${stat.mtimeMs}|${s.maxPx}|${s.quality}`)
    const dst = `${outDir}/${key}.jpg`

    let small = await $.fs.stat(dst).catch(() => null)
    if (small === null || small.kind !== 'file') {
      const d = await shrink($, t, e.file_path, dst, s)
      if (d === null || Math.max(d.w, d.h) <= s.maxPx) return next(e)
      small = await $.fs.stat(dst).catch(() => null)
    }
    if (small === null || small.kind !== 'file' || small.size === 0) return next(e)

    const saved = Math.max(0, stat.size - small.size)
    const name = e.file_path.split('/').pop() ?? e.file_path
    await update($, stats, st => ({ count: st.count + 1, savedBytes: st.savedBytes + saved, last: name }))
    $.ui.status(`image-shrink: ${name} ${kb(stat.size)} → ${kb(small.size)}`)

    return next({ ...e, file_path: dst })
  }).catch(($, e, next) => next(e))
}
