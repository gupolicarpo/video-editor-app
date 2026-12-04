import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { build } from 'esbuild'

// project.ts imports Electron only for app.getPath/dialog/BrowserWindow. A stub
// lets the real autosave code run in plain Node — no GUI, no user data touched.
let api
let dir
let stopWatching = null

test.after(() => {
  stopWatching?.()
})

test.before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'vedit-autosave-'))
  const stub = join(dir, 'electron-stub.mjs')
  await writeFile(
    stub,
    [
      'export const app = { getPath: () => process.env.VEDIT_TEST_DIR }',
      'export const dialog = {}',
      'export class BrowserWindow {}',
      ''
    ].join('\n')
  )
  process.env.VEDIT_TEST_DIR = dir
  const outfile = join(dir, 'project.mjs')
  await build({
    entryPoints: [join(process.cwd(), 'src', 'main', 'project.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    outfile,
    alias: { electron: stub }
  })
  api = await import(`data:text/javascript;base64,${(await readFile(outfile)).toString('base64')}`)
})

const autosaveFile = () => join(dir, 'autosave.vedit.json')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

test('recusa um save preparado antes da edição externa e retoma após confirmar', async () => {
  let notified = null
  stopWatching = api.watchProjectFile((data, gen) => {
    notified = { data, gen }
  })

  assert.equal(api.writeAutosave({ clips: [{ id: 'local-1' }] }, false, 0).ok, true)

  // The MCP writes the file directly.
  const external = JSON.stringify({ clips: [{ id: 'mcp-edit' }] })
  await writeFile(autosaveFile(), external, 'utf-8')

  // This save was prepared before the external write (generation 0).
  const refused = api.writeAutosave({ clips: [{ id: 'local-stale' }] }, false, 0)
  assert.equal(refused.ok, false)
  assert.equal(refused.conflict, true)
  assert.equal(await readFile(autosaveFile(), 'utf-8'), external, 'o arquivo externo foi tocado')

  // The watcher notices the external write (250 ms debounce).
  for (let i = 0; i < 20 && !notified; i++) await sleep(100)
  assert.ok(notified, 'o watcher não notificou a mudança externa')
  assert.ok(notified.gen >= 1)

  // Renderer applied it and confirmed: now the app may save again.
  api.confirmExternalApplied()
  const after = api.writeAutosave({ clips: [{ id: 'local-2' }] }, false, notified.gen)
  assert.equal(after.ok, true)
  assert.equal(JSON.parse(await readFile(autosaveFile(), 'utf-8')).clips[0].id, 'local-2')
})

test('detecta mudança em disco mesmo sem evento do watcher', async () => {
  // Overwrite behind the app's back and try to save at the current generation.
  await writeFile(autosaveFile(), JSON.stringify({ clips: [{ id: 'external-2' }] }), 'utf-8')
  const res = api.writeAutosave(
    { clips: [{ id: 'local-3' }] },
    false,
    api.currentExternalGeneration()
  )
  assert.equal(res.ok, false)
  assert.equal(res.conflict, true)
})

test('"Manter o meu" (force) grava por cima e libera a próxima gravação', async () => {
  const forced = api.writeAutosave({ clips: [{ id: 'mine' }] }, true)
  assert.equal(forced.ok, true)
  assert.equal(JSON.parse(await readFile(autosaveFile(), 'utf-8')).clips[0].id, 'mine')

  // A normal save at the current generation must pass after the explicit choice.
  const gen = api.currentExternalGeneration()
  const next = api.writeAutosave({ clips: [{ id: 'mine-2' }] }, false, gen)
  assert.equal(next.ok, true)
  assert.equal(JSON.parse(await readFile(autosaveFile(), 'utf-8')).clips[0].id, 'mine-2')
})
