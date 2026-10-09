import { join, extname } from 'path'
import { readFileSync, writeFileSync, mkdirSync } from 'fs'
import { randomUUID } from 'crypto'
import { app } from 'electron'
import { loadSettings } from '../settings'
import { hfModel, hfBody, type HfRequest } from '../../shared/higgsfield'

// Geração de vídeo pela API da Higgsfield (docs.higgsfield.ai).
//
// Fluxo, como documentado:
//   1. imagens locais sobem por URL pré-assinada:
//        POST /files/generate-upload-url {content_type} -> {upload_url, upload_headers, public_url}
//        PUT  upload_url (com upload_headers; SEM a chave da Higgsfield)
//   2. POST /estimate/<modelo> com o mesmo corpo -> {credits, usd}  (custo real, antes de gastar)
//   3. POST /<modelo> -> {request_id, status_url, cancel_url}
//   4. GET status_url até status terminal: completed | failed | nsfw | canceled
//      (backoff 2 s -> 10 s, ×1,5, como a doc recomenda)
//   5. baixa video.url para a pasta de mídia gerada — a Higgsfield guarda o
//      resultado por 7 dias, não mais.
// Cobrança só em sucesso; falha, nsfw e cancelado não são cobrados.

const API = 'https://api.higgsfield.ai'
type StatusFn = (s: { stage: string; message: string }) => void
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

interface HfStatus {
  status: 'queued' | 'in_progress' | 'completed' | 'failed' | 'nsfw' | 'canceled'
  request_id: string
  status_url?: string
  cancel_url?: string
  error?: string | null
  video?: { url?: string }
}

// A Higgsfield entrega a chave como UM texto "ID:SECRET". Aceita das três
// formas: o texto inteiro colado em qualquer um dos campos, ou as duas partes
// separadas. Também tolera "Key " na frente e espaços/aspas em volta.
export function hfCredential(): string {
  const s = loadSettings()
  const limpa = (v: string): string => (v || '').trim().replace(/^key\s+/i, '').replace(/^["']|["']$/g, '').trim()
  const id = limpa(s.higgsfieldKeyId)
  const sec = limpa(s.higgsfieldKeySecret)
  if (id.includes(':')) return id
  if (sec.includes(':')) return sec
  if (id && sec) return `${id}:${sec}`
  return ''
}

function auth(): Record<string, string> {
  const cred = hfCredential()
  if (!cred) {
    throw new Error('Configure a chave Higgsfield em ⚙ Configurações (cole o texto ID:SECRET inteiro no campo Key ID).')
  }
  return { Authorization: `Key ${cred}` }
}

function mediaDir(): string {
  const s = loadSettings()
  const dir = s.mediaDir || join(app.getPath('userData'), 'generated')
  mkdirSync(dir, { recursive: true })
  return dir
}

async function postJson<T>(path: string, body: unknown, extra: Record<string, string> = {}): Promise<T> {
  const r = await fetch(`${API}/${path.replace(/^\//, '')}`, {
    method: 'POST',
    headers: { ...auth(), 'Content-Type': 'application/json', ...extra },
    body: JSON.stringify(body)
  })
  const txt = await r.text()
  if (!r.ok) {
    let msg = txt.slice(0, 400)
    try {
      const j = JSON.parse(txt)
      msg = j.error || j.message || j.detail || msg
      if (typeof msg !== 'string') msg = JSON.stringify(msg).slice(0, 400)
    } catch {
      /* texto puro */
    }
    if (r.status === 401) msg = 'Chave recusada (401). Confira ID e Secret em ⚙ Configurações.'
    throw new Error(`Higgsfield ${r.status}: ${msg}`)
  }
  return JSON.parse(txt) as T
}

const MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.wav': 'audio/wav'
}

// Sobe um arquivo local e devolve a URL pública que os modelos aceitam.
export async function hfUpload(localPath: string, onStatus?: StatusFn): Promise<string> {
  const contentType = MIME[extname(localPath).toLowerCase()]
  if (!contentType) throw new Error(`Formato não aceito pela Higgsfield: ${extname(localPath)}`)
  onStatus?.({ stage: 'upload', message: `Enviando ${localPath.split(/[\\/]/).pop()}…` })
  const pre = await postJson<{ upload_url: string; upload_headers?: Record<string, string>; public_url: string }>(
    'files/generate-upload-url',
    { content_type: contentType }
  )
  const put = await fetch(pre.upload_url, {
    method: 'PUT',
    // só os cabeçalhos devolvidos — a doc é explícita: nunca mandar a chave
    // da API para a URL de armazenamento
    headers: { ...(pre.upload_headers || {}), 'Content-Type': contentType },
    body: readFileSync(localPath)
  })
  if (!put.ok) throw new Error(`Upload falhou (${put.status}).`)
  return pre.public_url
}

export interface HfPrepared {
  ok: boolean
  error?: string
  body?: Record<string, unknown>
  path?: string
  usd?: number
  credits?: number
}

// Etapa 1+2: upload das imagens e estimativa de custo. Devolve o corpo pronto
// para o renderer confirmar o orçamento antes de gastar.
export async function hfPrepare(req: HfRequest, onStatus: StatusFn): Promise<HfPrepared> {
  try {
    const m = hfModel(req.modelId)
    if (!m) throw new Error(`Modelo desconhecido: ${req.modelId}`)
    const urls: string[] = []
    for (const p of (req.imagePaths || []).slice(0, Math.max(0, m.maxImages))) urls.push(await hfUpload(p, onStatus))
    const body = hfBody(req, urls)
    onStatus({ stage: 'estimate', message: 'Consultando o custo…' })
    let usd: number | undefined
    let credits: number | undefined
    try {
      const est = await postJson<{ credits?: string | number; usd?: string | number }>(`estimate/${m.path}`, body)
      usd = est.usd !== undefined ? Number(est.usd) : undefined
      credits = est.credits !== undefined ? Number(est.credits) : undefined
    } catch (e) {
      // a estimativa é informativa: sem ela a geração continua, com aviso
      onStatus({ stage: 'estimate', message: `Sem estimativa de custo (${(e as Error).message.slice(0, 80)})` })
    }
    return { ok: true, body, path: m.path, usd, credits }
  } catch (err) {
    return { ok: false, error: (err as Error).message || String(err) }
  }
}

let cancelUrlAtual: string | null = null
let cancelado = false

export async function hfCancel(): Promise<boolean> {
  cancelado = true
  if (!cancelUrlAtual) return false
  try {
    await fetch(cancelUrlAtual, { method: 'POST', headers: auth() })
    return true
  } catch {
    return false
  }
}

// Etapa 3+4+5: envia, acompanha e baixa.
export async function hfGenerate(
  path: string,
  body: Record<string, unknown>,
  modelId: string,
  onStatus: StatusFn
): Promise<{ ok: boolean; mediaPath?: string; error?: string; requestId?: string }> {
  cancelado = false
  cancelUrlAtual = null
  try {
    onStatus({ stage: 'submit', message: 'Enviando para a Higgsfield…' })
    const first = await postJson<HfStatus>(path, body, { 'Idempotency-Key': randomUUID() })
    const requestId = first.request_id
    const statusUrl = first.status_url || `${API}/requests/${requestId}/status`
    cancelUrlAtual = first.cancel_url || `${API}/requests/${requestId}/cancel`

    let st: HfStatus = first
    let delay = 2000
    const inicio = Date.now()
    while (st.status === 'queued' || st.status === 'in_progress') {
      if (cancelado) throw new Error('Cancelado.')
      if (Date.now() - inicio > 30 * 60 * 1000) throw new Error('Higgsfield: tempo limite (30 min).')
      await sleep(delay + Math.random() * 500)
      delay = Math.min(delay * 1.5, 10000)
      const r = await fetch(statusUrl, { headers: auth() })
      if (r.status === 401) throw new Error('Chave recusada (401) ao consultar o status.')
      if (r.status === 404) throw new Error('Pedido não encontrado (404) ao consultar o status.')
      if (!r.ok) continue // 5xx: tenta de novo com o backoff
      st = (await r.json()) as HfStatus
      onStatus({
        stage: 'poll',
        message: st.status === 'queued' ? 'Na fila da Higgsfield…' : `Gerando… (${Math.round((Date.now() - inicio) / 1000)} s)`
      })
    }
    if (st.status === 'nsfw') throw new Error('A Higgsfield recusou por moderação de conteúdo (nsfw). Nada foi cobrado.')
    if (st.status === 'canceled') throw new Error('Cancelado. Nada foi cobrado.')
    if (st.status === 'failed') throw new Error(`Higgsfield falhou: ${st.error || 'sem detalhe'}. Nada foi cobrado.`)
    const url = st.video?.url
    if (!url) throw new Error('Concluído, mas sem URL de vídeo na resposta.')

    onStatus({ stage: 'download', message: 'Baixando o vídeo…' })
    const buf = Buffer.from(await (await fetch(url)).arrayBuffer())
    const out = join(mediaDir(), `higgsfield-${modelId}-${Date.now()}.mp4`)
    writeFileSync(out, buf)
    return { ok: true, mediaPath: out, requestId }
  } catch (err) {
    return { ok: false, error: (err as Error).message || String(err) }
  } finally {
    cancelUrlAtual = null
  }
}

// Teste de conexão SEM gastar crédito: a estimativa de custo exige a chave e
// responde o preço de um pedido — se vier um valor, a chave está certa.
export async function hfTest(): Promise<{ ok: boolean; message: string }> {
  try {
    const m = hfModel('kling-2.5-turbo-pro-t2v')!
    const est = await postJson<{ credits?: string | number; usd?: string | number }>(`estimate/${m.path}`, {
      prompt: 'teste de conexão',
      duration: 5
    })
    const usd = est.usd !== undefined ? Number(est.usd) : NaN
    return {
      ok: true,
      message: `✅ Chave aceita. Exemplo: ${m.label} (5 s) custa US$ ${isNaN(usd) ? '?' : usd.toFixed(3)}${est.credits !== undefined ? ` (${est.credits} créditos)` : ''}.`
    }
  } catch (err) {
    return { ok: false, message: `❌ ${(err as Error).message || String(err)}` }
  }
}
