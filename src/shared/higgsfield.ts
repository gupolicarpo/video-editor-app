// Catálogo dos modelos de vídeo da Higgsfield que o app expõe. Compartilhado
// entre o renderer (painel) e o main (monta o corpo da requisição).
//
// Fonte: docs.higgsfield.ai (OpenAPI em /docs/openapi.json e as páginas dos
// modelos Seedance). Cada entrada guarda o CAMINHO do endpoint e o que o modelo
// aceita, para o painel só oferecer o que existe.
export type HfKind = 't2v' | 'i2v' | 'ref2v'

export interface HfModel {
  id: string
  label: string
  path: string // POST https://api.higgsfield.ai/<path>
  kind: HfKind
  // duração: lista fechada (Kling/MiniMax) ou faixa (Seedance)
  durations?: number[]
  durationRange?: { min: number; max: number; default: number }
  resolutions?: string[]
  aspects?: string[]
  audio?: boolean // suporta generate_audio
  maxImages: number // 0 = texto puro; 1 = image_url; >1 = image_urls
  negativePrompt?: boolean
  cfg?: boolean
  notes: string
}

export const HF_MODELS: HfModel[] = [
  {
    id: 'seedance-2.5-ref',
    label: 'Seedance 2.5 — referência → vídeo',
    path: 'bytedance/seedance-2.5/reference-to-video',
    kind: 'ref2v',
    durationRange: { min: 4, max: 30, default: 5 },
    resolutions: ['480p', '720p', '1080p'],
    aspects: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'],
    audio: true,
    maxImages: 30,
    notes: 'Até 30 imagens de referência, até 30 s, gera áudio.'
  },
  {
    id: 'seedance-2.0-ref',
    label: 'Seedance 2.0 — referência → vídeo',
    path: 'bytedance/seedance-2.0/reference-to-video',
    kind: 'ref2v',
    durationRange: { min: 4, max: 15, default: 5 },
    resolutions: ['480p', '720p', '1080p', '4k'],
    aspects: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'],
    audio: true,
    maxImages: 9,
    notes: 'Até 9 imagens, até 15 s, até 4K, gera áudio.'
  },
  {
    id: 'kling-2.5-turbo-pro-t2v',
    label: 'Kling 2.5 Turbo Pro — texto → vídeo',
    path: 'kling-video/v2.5-turbo/pro/text-to-video',
    kind: 't2v',
    durations: [5, 10],
    maxImages: 0,
    negativePrompt: true,
    cfg: true,
    notes: '5 ou 10 s.'
  },
  {
    id: 'kling-2.5-turbo-pro-i2v',
    label: 'Kling 2.5 Turbo Pro — imagem → vídeo',
    path: 'kling-video/v2.5-turbo/pro/image-to-video',
    kind: 'i2v',
    durations: [5, 10],
    maxImages: 1,
    negativePrompt: true,
    cfg: true,
    notes: '1 imagem inicial, 5 ou 10 s.'
  },
  {
    id: 'kling-2.5-turbo-std-i2v',
    label: 'Kling 2.5 Turbo Standard — imagem → vídeo',
    path: 'kling-video/v2.5-turbo/standard/image-to-video',
    kind: 'i2v',
    durations: [5, 10],
    maxImages: 1,
    negativePrompt: true,
    cfg: true,
    notes: 'Mais barato que o Pro. 1 imagem, 5 ou 10 s.'
  },
  {
    id: 'hailuo-2.3-t2v',
    label: 'MiniMax Hailuo 2.3 — texto → vídeo',
    path: 'minimax/hailuo-2.3/standard/text-to-video',
    kind: 't2v',
    durations: [6, 10],
    maxImages: 0,
    notes: '6 ou 10 s.'
  },
  {
    id: 'hailuo-2.3-i2v',
    label: 'MiniMax Hailuo 2.3 — imagem → vídeo',
    path: 'minimax/hailuo-2.3/standard/image-to-video',
    kind: 'i2v',
    durations: [6, 10],
    maxImages: 1,
    notes: '1 imagem inicial, 6 ou 10 s.'
  }
]

export function hfModel(id: string): HfModel | undefined {
  return HF_MODELS.find((m) => m.id === id)
}

// O que o painel manda para o main.
export interface HfRequest {
  modelId: string
  prompt: string
  negativePrompt?: string
  duration: number
  resolution?: string
  aspectRatio?: string
  generateAudio?: boolean
  imagePaths: string[] // arquivos locais; o main faz o upload
}

// Monta o corpo JSON exatamente como o modelo espera. `imageUrls` já são as
// URLs públicas devolvidas pelo upload.
export function hfBody(req: HfRequest, imageUrls: string[]): Record<string, unknown> {
  const m = hfModel(req.modelId)
  if (!m) throw new Error(`Modelo desconhecido: ${req.modelId}`)
  const body: Record<string, unknown> = {}
  const prompt = (req.prompt || '').trim()
  if (m.kind !== 'ref2v' || prompt) body.prompt = prompt
  if (m.durations) {
    body.duration = m.durations.includes(req.duration) ? req.duration : m.durations[0]
  } else if (m.durationRange) {
    body.duration = Math.round(
      Math.min(m.durationRange.max, Math.max(m.durationRange.min, req.duration || m.durationRange.default))
    )
  }
  if (m.maxImages === 1) {
    if (!imageUrls[0]) throw new Error('Este modelo precisa de uma imagem inicial.')
    body.image_url = imageUrls[0]
  } else if (m.maxImages > 1) {
    if (imageUrls.length === 0) throw new Error('Este modelo precisa de pelo menos uma imagem de referência.')
    body.image_urls = imageUrls.slice(0, m.maxImages)
  }
  if (m.resolutions && req.resolution && m.resolutions.includes(req.resolution)) body.resolution = req.resolution
  if (m.aspects && req.aspectRatio && m.aspects.includes(req.aspectRatio)) body.aspect_ratio = req.aspectRatio
  if (m.audio && req.generateAudio !== undefined) body.generate_audio = !!req.generateAudio
  if (m.negativePrompt && req.negativePrompt?.trim()) body.negative_prompt = req.negativePrompt.trim()
  return body
}
