import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { build } from 'esbuild'

// Modo "Só áudio" do painel Gravar: a fala cai numa faixa de ÁUDIO livre
// durante toda a sua duração, começando na agulha, sem cobrir nada.
let freeLane

test.before(async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vedit-audio-rec-'))
  const outfile = join(dir, 'lanes.mjs')
  await build({
    entryPoints: ['src/renderer/src/lanes.ts'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile,
    logLevel: 'silent'
  })
  ;({ freeLane } = await import('file://' + outfile.replace(/\\/g, '/')))
})

const T = [
  { id: 'v1', kind: 'video', name: 'Vídeo 1' },
  { id: 'a1', kind: 'audio', name: 'Áudio 1' },
  { id: 'a2', kind: 'audio', name: 'Áudio 2' }
]
const clip = (trackId, start, duration) => ({ id: trackId + start, trackId, start, duration })

test('faixa de áudio livre: usa a primeira de áudio, nunca a de vídeo', () => {
  const r = freeLane('audio', T, [], 10, 5)
  assert.equal(r.trackId, 'a1')
  assert.equal(r.tracks, T)
})

test('caso traiçoeiro: livre na agulha mas ocupada logo depois -> próxima faixa', () => {
  // a1 tem um clipe começando em 12; a fala vai de 10 a 15 e o cobriria
  const r = freeLane('audio', T, [clip('a1', 12, 3)], 10, 5)
  assert.equal(r.trackId, 'a2')
})

test('clipe que termina exatamente na agulha não bloqueia', () => {
  const r = freeLane('audio', T, [clip('a1', 4, 6)], 10, 5)
  assert.equal(r.trackId, 'a1')
})

test('todas as faixas de áudio ocupadas -> cria uma nova de áudio, no fim', () => {
  const r = freeLane('audio', T, [clip('a1', 9, 3), clip('a2', 14, 3)], 10, 5)
  const nova = r.tracks.find((t) => t.id === r.trackId)
  assert.equal(nova.kind, 'audio')
  assert.equal(nova.name, 'Áudio 3')
  assert.equal(r.tracks.length, 4)
  assert.equal(r.tracks[3].id, r.trackId)
})

test('nunca cobre: busca ao acaso, a faixa escolhida está sempre livre no intervalo', () => {
  let seed = 7
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)
  for (let i = 0; i < 500; i++) {
    const clips = Array.from({ length: Math.floor(rnd() * 8) }, () =>
      clip(rnd() < 0.5 ? 'a1' : 'a2', rnd() * 30, 0.1 + rnd() * 6)
    )
    const start = rnd() * 30, dur = 0.1 + rnd() * 6
    const r = freeLane('audio', T, clips, start, dur)
    assert.equal(r.tracks.find((t) => t.id === r.trackId).kind, 'audio')
    const cobre = clips.some(
      (c) => c.trackId === r.trackId && c.start < start + dur - 1e-3 && c.start + c.duration > start + 1e-3
    )
    assert.equal(cobre, false, `iteração ${i}`)
  }
})

test('vídeo continua igual: lane nova de vídeo entra no topo', () => {
  const r = freeLane('video', T, [clip('v1', 0, 20)], 10, 5)
  assert.equal(r.tracks[0].id, r.trackId)
  assert.equal(r.tracks[0].kind, 'video')
  assert.equal(r.tracks[0].name, 'Vídeo 2')
})

// ---- Fatia 2: fechar a gravação Só áudio vira .m4a sem vídeo ----
import { execFileSync } from 'node:child_process'
import { readFileSync, existsSync } from 'node:fs'

async function loadRecord() {
  const dir = await mkdtemp(join(tmpdir(), 'vedit-rec-main-'))
  const outfile = join(dir, 'record.mjs')
  await build({
    entryPoints: ['src/main/record.ts'], bundle: true, platform: 'node', format: 'esm',
    outfile, logLevel: 'silent', packages: 'external'
  })
  return import('file://' + outfile.replace(/\\/g, '/'))
}

test('Só áudio: o .webm do microfone vira .m4a só com áudio, duração preservada', async () => {
  const rec = await loadRecord()
  const user = await mkdtemp(join(tmpdir(), 'vedit-ud-'))
  const src = join(user, 'mic.webm')
  // fala de teste: 2,5 s de tom em Opus/WebM, como o MediaRecorder entrega
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=f=440:d=2.5', '-c:a', 'libopus', src])
  const id = rec.openRecordingStream(user, 'fala-teste')
  rec.writeRecordingChunk(id, readFileSync(src))
  const r = await rec.closeRecordingStream(user, id, 30, true, true)
  assert.match(r.path, /fala-teste\.m4a$/)
  assert.equal(r.hasVideo, false)
  assert.equal(r.hasAudio, true)
  assert.ok(Math.abs(r.duration - 2.5) < 0.1, 'duração ' + r.duration)
  const streams = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', r.path]).toString().trim()
  assert.equal(streams, 'audio')
  assert.equal(existsSync(join(user, 'recordings', 'fala-teste.webm')), false, 'bruto apagado após sucesso')
})

test('Só áudio: se a conversão falhar, o bruto fica no disco', async () => {
  const rec = await loadRecord()
  const user = await mkdtemp(join(tmpdir(), 'vedit-ud-'))
  const id = rec.openRecordingStream(user, 'fala-ruim')
  rec.writeRecordingChunk(id, Buffer.from('isto não é áudio'))
  await assert.rejects(rec.closeRecordingStream(user, id, 30, true, true))
  assert.equal(existsSync(join(user, 'recordings', 'fala-ruim.webm')), true)
})
