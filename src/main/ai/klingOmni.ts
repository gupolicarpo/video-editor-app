import { join, extname } from 'path'
import { tmpdir } from 'os'
import { readFileSync, writeFileSync, mkdirSync, existsSync, unlinkSync } from 'fs'
import { randomUUID } from 'crypto'
import { app } from 'electron'
import { loadSettings } from '../settings'
import { klingJwt } from './kling'
import { extractSegment, probeMedia } from '../ffmpeg'
import { uploadTemporarySeedanceVideo, hasSeedanceTosConfig } from './tosUpload'
import { hfUpload } from './higgsfield'

// Kling Omni (nova API, base Singapura): edição de vídeo com avatar/fundo de referência.

const BASE = 'https://api-singapore.klingai.com'
type StatusFn = (s: { stage: string; message: string }) => void
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export type OmniModel = 'kling-3.0-omni' | 'kling-o1'
export const OMNI_MAX_SECONDS: Record<OmniModel, number> = { 'kling-3.0-omni': 15.5, 'kling-o1': 10 }
export const OMNI_MIN_SECONDS = 3

export interface KlingOmniParams {
  videoPath: string
  inPoint: number
  duration: number
  model: OmniModel
  resolution: '720p' | '1080p'
  prompt: string
  images: { path: string; id: string }[]
  elementId?: string
}

function mediaDir(): string {
  const s = loadSettings()
  const dir = s.mediaDir || join(app.getPath('userData'), 'generated')
  mkdirSync(dir, { recursive: true })
  return dir
}

function authHeader(): Record<string, string> {
  const s = loadSettings()
  if (s.klingApiKey && s.klingApiKey.trim()) return { Authorization: `Bearer ${s.klingApiKey.trim()}` }
  if (s.klingAccessKey && s.klingSecretKey) return { Authorization: `Bearer ${klingJwt(s.klingAccessKey, s.klingSecretKey)}` }
  throw new Error('Configure a Kling API Key (ou Access Key + Secret) em ⚙ Configurações.')
}

async function kreq(method: 'GET' | 'POST', path: string, body?: unknown): Promise<any> {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: { ...authHeader(), 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  const txt = await r.text()
  if (!r.ok) {
    throw new Error(
      `Kling recusou (${r.status}): ${txt.slice(0, 500)}${
        r.status === 401 || r.status === 403 ? ' — talvez precise de uma API Key nova em Configurações' : ''
      }`
    )
  }
  try {
    return JSON.parse(txt)
  } catch {
    throw new Error('Kling devolveu resposta inválida: ' + txt.slice(0, 300))
  }
}

function imageDataUrl(path: string): string {
  const ext = extname(path).toLowerCase()
  const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg'
  return `data:${mime};base64,${readFileSync(path).toString('base64')}`
}

export async function klingListElements(): Promise<{ name: string; id: string }[]> {
  const j = await kreq('GET', '/v1/general/advanced-custom-elements?pageNum=1&pageSize=200')
  const out: { name: string; id: string }[] = []
  const data = Array.isArray(j?.data) ? j.data : []
  for (const d of data) {
    for (const el of d?.task_result?.elements || []) {
      if (el?.status === 'succeed' && el.element_id) out.push({ id: String(el.element_id), name: String(el.element_name || el.element_id) })
    }
  }
  return out
}

export async function klingCreateElement(
  name: string,
  frontalPath: string,
  extraPaths: string[]
): Promise<{ name: string; id: string }> {
  const refs = extraPaths.slice(0, 3)
  if (!refs.length) throw new Error('Envie ao menos 1 imagem lateral/extra além da frontal.')
  const body = {
    element_name: name.slice(0, 20),
    element_description: name.slice(0, 100),
    reference_type: 'image_refer',
    element_image_list: {
      frontal_image: imageDataUrl(frontalPath),
      refer_images: refs.map((p) => ({ image_url: imageDataUrl(p) }))
    }
  }
  const created = await kreq('POST', '/v1/general/advanced-custom-elements', body)
  const direct = created?.data?.task_result?.elements?.[0]?.element_id
  if (direct) return { name, id: String(direct) }
  const taskId = created?.data?.task_id || created?.data?.id
  if (!taskId) throw new Error('Kling não devolveu task do elemento: ' + JSON.stringify(created).slice(0, 400))
  for (let i = 0; i < 120; i++) {
    await sleep(5000)
    const st = await kreq('GET', `/v1/general/advanced-custom-elements/${taskId}`)
    const d = st?.data
    const id = d?.task_result?.elements?.[0]?.element_id
    const status = d?.task_status || d?.status
    if (id && (!status || status === 'succeed')) return { name, id: String(id) }
    if (status === 'failed') throw new Error('Kling falhou ao criar o elemento: ' + (d?.task_status_msg || JSON.stringify(st).slice(0, 400)))
    if (i === 3) console.warn('[kling] criação de elemento ainda pendente:', JSON.stringify(st).slice(0, 600))
  }
  throw new Error('Kling: tempo limite criando o elemento.')
}

export async function klingOmniEdit(p: KlingOmniParams, onStatus: StatusFn): Promise<{ path: string }> {
  const max = OMNI_MAX_SECONDS[p.model]
  if (p.duration < OMNI_MIN_SECONDS || p.duration > max)
    throw new Error(`Duração de ${p.duration.toFixed(1)}s fora do limite do modelo (${OMNI_MIN_SECONDS}–${max}s).`)
  if (p.images.length + (p.elementId ? 1 : 0) > 4) throw new Error('Máximo de 4 referências (imagens + elemento) com vídeo.')

  const s = loadSettings()
  const tos = {
    region: s.seedanceTosRegion,
    endpoint: s.seedanceTosEndpoint,
    bucket: s.seedanceTosBucket,
    accessKeyId: s.seedanceTosAccessKey,
    accessKeySecret: s.seedanceTosSecretKey
  }
  const useTos = hasSeedanceTosConfig(tos)
  const useHf = !!(s.higgsfieldKeyId && s.higgsfieldKeySecret)
  if (!useTos && !useHf)
    throw new Error('Para enviar o vídeo, configure o bucket TOS (Seedance) ou a chave da Higgsfield em Configurações.')

  const temps: string[] = []
  let remove: (() => Promise<void>) | null = null
  try {
    onStatus({ stage: 'prepare', message: 'Cortando o trecho do clipe…' })
    const meta = await probeMedia(p.videoPath)
    const w = meta.width
    const h = meta.height
    const short = Math.min(w, h)
    const long = Math.max(w, h)
    let vf = 'scale=trunc(iw/2)*2:trunc(ih/2)*2'
    if (short < 700) vf = "scale='if(lt(iw,ih),720,-2)':'if(lt(iw,ih),-2,720)'"
    else if (long > 2160) vf = "scale='if(gt(iw,ih),1920,-2)':'if(gt(iw,ih),-2,1920)'"
    if (meta.fps > 60) vf += ',fps=30'
    const seg = join(tmpdir(), `vedit-omni-${Date.now()}.mp4`)
    temps.push(seg)
    await extractSegment(p.videoPath, p.inPoint, p.duration, seg, { maxDur: 15.5, vf })

    let url: string
    if (useTos) {
      const up = await uploadTemporarySeedanceVideo(tos, seg, (pc) =>
        onStatus({ stage: 'upload', message: `Enviando o vídeo… ${pc}%` })
      )
      remove = up.remove
      url = up.url
    } else {
      url = await hfUpload(seg, onStatus)
    }

    const contents: Record<string, unknown>[] = [{ type: 'prompt', text: p.prompt }]
    for (const im of p.images) contents.push({ type: 'refer_image', url: imageDataUrl(im.path), id: im.id })
    if (p.elementId) contents.push({ type: 'element', element_id: p.elementId, id: 'avatar' })
    contents.push({ type: 'base_video', url, id: 'video_1' })

    onStatus({ stage: 'submit', message: 'Enviando para o Kling Omni…' })
    const created = await kreq('POST', `/omni-video/${p.model}`, {
      contents,
      settings: { resolution: p.resolution, audio: 'off' },
      options: { external_task_id: randomUUID() }
    })
    const taskId = created?.data?.id
    if (!taskId) throw new Error('Kling sem id de tarefa: ' + JSON.stringify(created).slice(0, 400))

    for (let i = 0; i < 240; i++) {
      await sleep(5000)
      const st = await kreq('GET', `/tasks?task_ids=${encodeURIComponent(taskId)}`)
      const t = st?.data?.[0]
      const status = t?.status
      onStatus({ stage: 'poll', message: `Kling Omni: ${status || 'processando'}…` })
      if (status === 'failed') throw new Error('Kling falhou: ' + (t?.message || JSON.stringify(t).slice(0, 400)))
      if (status === 'succeeded') {
        const outUrl = (t.outputs || []).find((o: any) => o?.type === 'video')?.url
        if (!outUrl) throw new Error('Kling concluído sem vídeo: ' + JSON.stringify(t).slice(0, 400))
        onStatus({ stage: 'download', message: 'Baixando o resultado…' })
        const r = await fetch(outUrl)
        if (!r.ok) throw new Error(`Falha ao baixar o resultado (${r.status}).`)
        const out = join(mediaDir(), `kling-omni-${Date.now()}.mp4`)
        writeFileSync(out, Buffer.from(await r.arrayBuffer()))
        return { path: out }
      }
    }
    throw new Error('Kling Omni: tempo limite excedido.')
  } finally {
    if (remove) await remove().catch(() => undefined)
    for (const f of temps) if (existsSync(f)) try { unlinkSync(f) } catch { /* ignore */ }
  }
}
