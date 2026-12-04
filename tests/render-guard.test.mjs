import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { build } from 'esbuild'

let api

test.before(async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vedit-render-guard-'))
  const outfile = join(dir, 'ffmpeg.mjs')
  // ffmpeg.ts is deliberately Electron-free, so the render engine bundles and
  // runs in plain Node — exactly what the MCP already relies on.
  await build({
    entryPoints: [join(process.cwd(), 'src', 'main', 'ffmpeg.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    outfile
  })
  api = await import(`data:text/javascript;base64,${(await readFile(outfile)).toString('base64')}`)
})

const clip = (mediaPath) => ({
  id: 'c1',
  mediaPath,
  type: 'video',
  trackOrder: 1,
  start: 0,
  duration: 4,
  inPoint: 0,
  volume: 1,
  pan: 0,
  scale: 1,
  scaleX: 1,
  scaleY: 1,
  xFrac: 0,
  yFrac: 0,
  rotate: 0,
  opacity: 1,
  fit: 'contain',
  speed: 1,
  fadeIn: 0,
  fadeOut: 0,
  brightness: 0,
  contrast: 1,
  saturation: 1,
  hasAudio: false
})

test('recusa exportar por cima de uma mídia da timeline', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vedit-guard-src-'))
  const src = join(dir, 'take.mp4')
  await writeFile(src, 'not a real video — the guard must fire before ffmpeg')

  const res = await api.renderTimeline(
    { outputPath: src, width: 640, height: 360, fps: 30, duration: 4, clips: [clip(src)] },
    () => {}
  )

  assert.equal(res.ok, false)
  assert.match(res.error, /mídias usadas na timeline/i)
})
