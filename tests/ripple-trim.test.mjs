import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { build } from 'esbuild'

// The first version of this file called `finishRippleTrim`, an API that never
// existed in any commit (checked with `git log -S`). The behaviour it described
// lives in groupTrim.applyTrimRipple since the group-trim refactor, so the test
// now targets the real API instead of a ghost.
let api

test.before(async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vedit-ripple-trim-test-'))
  const outfile = join(dir, 'ripple-trim.mjs')
  const source = [
    "export * from './src/renderer/src/rippleTrim'",
    "export * from './src/renderer/src/groupTrim'",
    ''
  ].join('\n')
  await build({
    stdin: {
      contents: source,
      loader: 'ts',
      sourcefile: 'ripple-trim-test-entry.ts',
      resolveDir: process.cwd()
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    outfile
  })
  api = await import(`data:text/javascript;base64,${(await readFile(outfile)).toString('base64')}`)
})

const clip = (id, start, duration, trackId = 'v1') => ({ id, start, duration, trackId })

// One clip's state at drag start, as Timeline builds it before calling
// applyTrimRipple.
const member = (start, duration, followers, over = {}) => ({
  start,
  duration,
  inPoint: 0,
  speed: 1,
  srcDur: 10,
  followers,
  ...over
})

const members = (entries) => new Map(Object.entries(entries))
const startOf = (clips, id) => clips.find((c) => c.id === id).start

test('move toda a sequência colada e preserva um espaço intencional posterior', () => {
  const clips = [clip('a', 0, 2), clip('b', 2, 3), clip('c', 5, 1), clip('gap', 7, 2)]
  const followers = api.findRippleFollowers(clips, clips[0])
  assert.deepEqual(followers, [
    { id: 'b', start: 2 },
    { id: 'c', start: 5 }
  ])

  // The drag already made 'a' 0.5 s shorter; closing the gap moves b and c
  // left by that amount, and the intentional gap at 7 s stays put.
  const current = clips.map((c) => (c.id === 'a' ? { ...c, duration: 1.5 } : c))
  const result = api.applyTrimRipple(
    current,
    members({ a: member(0, 2, followers) }),
    -0.5
  )
  assert.equal(startOf(result, 'b'), 1.5)
  assert.equal(startOf(result, 'c'), 4.5)
  assert.equal(startOf(result, 'gap'), 7)
})

test('trim pela esquerda ancora o trecho e fecha a sequência', () => {
  const clips = [clip('a', 2, 3), clip('b', 5, 2)]
  const followers = api.findRippleFollowers(clips, clips[0])
  // During the drag the clip was already moved right; the ripple restores its
  // original left edge and pulls the follower back by the same delta.
  const duringDrag = clips.map((c) => (c.id === 'a' ? { ...c, start: 3, duration: 2 } : c))
  const result = api.applyTrimRipple(
    duringDrag,
    members({ a: member(2, 3, followers) }),
    -1
  )
  assert.equal(startOf(result, 'a'), 2)
  assert.equal(startOf(result, 'b'), 4)
})

test('não desloca clipes de outra faixa', () => {
  const clips = [clip('a', 0, 2), clip('b', 2, 2), clip('audio', 2, 2, 'a1')]
  const followers = api.findRippleFollowers(clips, clips[0])
  const result = api.applyTrimRipple(clips, members({ a: member(0, 2, followers) }), 1)

  assert.equal(startOf(result, 'b'), 3)
  assert.equal(startOf(result, 'audio'), 2)
})

test('o clipe aparado sem seguidores fica onde o arrasto deixou', () => {
  const clips = [clip('a', 0, 2)]
  const followers = api.findRippleFollowers(clips, clips[0])
  assert.deepEqual(followers, [])
  const duringDrag = [{ ...clips[0], duration: 1.2 }]
  const result = api.applyTrimRipple(duringDrag, members({ a: member(0, 2, followers) }), -0.8)
  assert.equal(result[0].start, 0)
  assert.equal(result[0].duration, 1.2)
})

test('o clamp do trim é coletivo: o limite mais apertado para todos', () => {
  const a = member(0, 2, [], { inPoint: 1, speed: 1 })
  const b = member(0, 2, [], { inPoint: 4, speed: 1 })
  // Trimming left by -10 s can only go to -1 s (a.inPoint / speed). Without the
  // collective clamp, b would be allowed to keep going and the pair would drift.
  assert.equal(api.clampTrimDelta([a, b], -10, 'trim-left'), -1)
  // Trimming right by +10 s stops at srcDur for the tightest member:
  // (10 - 4) / 1 - 2 = 4 s.
  assert.equal(api.clampTrimDelta([a, b], 10, 'trim-right'), 4)
})
