// E2E (app compilado em out/, instância isolada com mídia falsa): no modo Só áudio
// nenhuma faixa de VÍDEO pode ficar viva — a câmera aberta antes é desligada e
// nenhuma é aberta de novo. Sai com 1 se houver. Uso: node tests/e2e/so-audio-sem-camera.mjs
import { spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const proj = process.cwd()
const ud = mkdtempSync(join(tmpdir(), 'vedit-shot-'))
const p = spawn(join(proj, 'node_modules', 'electron', 'dist', 'electron.exe'),
  ['.', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--remote-debugging-port=9341'],
  { cwd: proj, env: { ...process.env, VEDIT_USER_DATA: ud }, stdio: 'ignore' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
try {
  let page
  for (let i = 0; i < 40 && !page; i++) {
    await sleep(500)
    try { page = (await (await fetch('http://127.0.0.1:9341/json')).json()).find((t) => t.type === 'page') } catch {}
  }
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((r) => (ws.onopen = r))
  let n = 0
  const call = (method, params = {}) => new Promise((res) => {
    const id = ++n
    const h = (ev) => { const m = JSON.parse(ev.data); if (m.id === id) { ws.removeEventListener('message', h); res(m.result) } }
    ws.addEventListener('message', h)
    ws.send(JSON.stringify({ id, method, params }))
  })
  const ev = async (js) => (await call('Runtime.evaluate', { expression: js, awaitPromise: true })).result?.value
  await sleep(2500)
  await ev(`(()=>{window.__streams=[];const o=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);navigator.mediaDevices.getUserMedia=async(c)=>{const st=await o(c);window.__streams.push(st);return st};return 1})()`)
  console.log('abriu painel:', await ev(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>/Gravar/.test(b.textContent));b?.click();return !!b})()`))
  await sleep(1500)
  console.log('modo:', await ev(`(()=>{const s=[...document.querySelectorAll('select')].find(s=>[...s.options].some(o=>o.value==='audio'));const set=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set;set.call(s,'audio');s.dispatchEvent(new Event('change',{bubbles:true}));return s.value})()`))
  await sleep(2500)
  // câmera aberta pelo modo inicial (Só câmera): pega as faixas de vídeo pelo <video> do painel antes da troca não dá — então conta tudo que existe
  const vivas = await ev(`(()=>{const t=[...window.__streams.flatMap(s=>s.getVideoTracks()),...[...document.querySelectorAll('video')].flatMap(v=>v.srcObject?v.srcObject.getVideoTracks():[])];return t.filter(x=>x.readyState==='live').length})()`)
  console.log('faixas de vídeo vivas no Só áudio:', vivas)
  process.exitCode = vivas === 0 ? 0 : 1
  ws.close()
} finally {
  p.kill()
}
