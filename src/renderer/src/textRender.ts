import type { Clip } from './types'

// Draw a text clip onto a full-canvas 2D context (used for export rasterization).
// Onde cada linha do texto vai parar. Fica separado de proposito: o desenho no
// export e a verificacao pre-exportacao PRECISAM concordar, e a unica forma de
// garantir isso e os dois lerem da mesma funcao.
// Paradas do gradiente vertical (por linha) do estilo "metal gravado" - lidas
// pelo export (canvas) e pelo preview (CSS), para nao divergirem.
export const TEXT_FILLS: Record<'silver' | 'gold', Array<[number, string]>> = {
  silver: [[0, '#ffffff'], [0.38, '#e9edf2'], [0.52, '#9aa3ad'], [0.7, '#d9dee4'], [1, '#f6f7f9']],
  gold: [[0, '#fff6d6'], [0.35, '#f3d58a'], [0.55, '#b8862f'], [0.75, '#e8c26a'], [1, '#fff0c2']]
}
export function textStrokeColor(fill: string | undefined): string {
  return fill === 'silver' ? 'rgba(20,16,12,0.9)' : fill === 'gold' ? 'rgba(40,22,5,0.95)' : 'rgba(0,0,0,0.85)'
}
// Filete dourado acima do bloco: espessura e afastamento (px) a partir do corpo
export function ruleMetrics(fontSize: number): { thick: number; gap: number } {
  return { thick: Math.max(2, fontSize * 0.06), gap: fontSize * 0.35 }
}

export interface TextLayout {
  lines: string[]
  fontSize: number
  lineHeight: number
  maxW: number
  cx: number
  cy: number
  totalH: number
}

export function layoutTextClip(
  ctx: CanvasRenderingContext2D,
  clip: Clip,
  W: number,
  H: number
): TextLayout | null {
  const t = clip.text
  if (!t) return null
  const fontSize = Math.max(4, t.fontSizeRel * H)
  const lineHeight = fontSize * 1.25
  ctx.font = `${t.italic ? 'italic ' : ''}${t.bold ? '700' : '400'} ${fontSize}px ${t.fontFamily}`
  ctx.textBaseline = 'middle'
  // espacamento entre letras ANTES de medir: afeta a quebra de linha. O canvas
  // (como o CSS) soma o espacamento tambem depois da ultima letra, entao o
  // centro bate com o do preview sem compensacao.
  ;(ctx as any).letterSpacing = t.letterSpacing ? `${t.letterSpacing * fontSize}px` : '0px'

  // O PREVIEW quebra linha: a caixa de texto tem `maxWidth: 94%`,
  // `whiteSpace: pre-wrap` e `wordBreak: break-word`. O rasterizador do export
  // quebrava SO em quebra de linha explicita, entao qualquer frase mais larga
  // que a tela saia numa linha unica vazando pelos dois lados: no preview
  // parecia certo e no arquivo final o texto sumia fora do quadro. Aqui a
  // quebra e reproduzida com a MESMA largura, medida no proprio contexto
  // (mesma fonte, mesmo tamanho) para bater com o que o preview mostra.
  // 94% da tela e o teto, mas quando o texto esta deslocado do centro a caixa
  // tambem nao pode passar da borda mais proxima — senao quebrar linha nao
  // resolve nada: o bloco inteiro sai do quadro pelo lado para onde foi
  // empurrado. O preview aplica exatamente a mesma conta em `maxWidth`.
  const cxTmp = (0.5 + clip.xFrac) * W
  // `wrapRel` (opcional) troca a regra automática por uma largura fixa — usado
  // ao converter 16:9 -> 9:16, onde a regra da borda mais próxima quebraria
  // textos que antes cabiam numa linha.
  const wrapWidth = t.wrapRel ? t.wrapRel * W : Math.min(W * 0.94, 2 * Math.min(cxTmp, W - cxTmp))
  const lines: string[] = []
  for (const para of t.content.split('\n')) {
    if (para === '') { lines.push(''); continue }
    let line = ''
    for (const word of para.split(' ')) {
      const test = line ? `${line} ${word}` : word
      if (ctx.measureText(test).width <= wrapWidth) { line = test; continue }
      if (line) { lines.push(line); line = '' }
      // palavra unica maior que a caixa: quebra por caractere, igual ao
      // `word-break: break-word` do preview
      if (ctx.measureText(word).width <= wrapWidth) { line = word; continue }
      let chunk = ''
      for (const ch of word) {
        if (ctx.measureText(chunk + ch).width > wrapWidth && chunk) {
          lines.push(chunk)
          chunk = ch
        } else chunk += ch
      }
      line = chunk
    }
    lines.push(line)
  }
  let maxW = 0
  for (const ln of lines) maxW = Math.max(maxW, ctx.measureText(ln).width)
  ;(ctx as any).letterSpacing = '0px'

  const cx = (0.5 + clip.xFrac) * W
  const cy = (0.5 + clip.yFrac) * H
  const totalH = lines.length * lineHeight
  return { lines, fontSize, lineHeight, maxW, cx, cy, totalH }
}

// Caixa que o texto ocupa no quadro, em pixels. Usada para avisar antes de
// exportar quando um texto vaza para fora da tela.
export function measureTextBox(
  clip: Clip,
  W: number,
  H: number
): { left: number; right: number; top: number; bottom: number } | null {
  const cv = document.createElement('canvas')
  cv.width = 8
  cv.height = 8
  const ctx = cv.getContext('2d')
  if (!ctx) return null
  const L = layoutTextClip(ctx, clip, W, H)
  if (!L) return null
  const pad = clip.text?.bgColor ? L.fontSize * 0.4 : 0
  return {
    left: L.cx - L.maxW / 2 - pad,
    right: L.cx + L.maxW / 2 + pad,
    top: L.cy - L.totalH / 2 - (clip.text?.ruleAbove ? ruleMetrics(L.fontSize).gap + ruleMetrics(L.fontSize).thick : 0),
    bottom: L.cy + L.totalH / 2
  }
}

// Draw a text clip onto a full-canvas 2D context (used for export rasterization).
export function drawTextClip(
  ctx: CanvasRenderingContext2D,
  clip: Clip,
  W: number,
  H: number
): void {
  const t = clip.text
  if (!t) return
  const L = layoutTextClip(ctx, clip, W, H)
  if (!L) return
  const { lines, fontSize, lineHeight, maxW, cx, cy, totalH } = L

  // O giro fixo e assado AQUI, em torno do centro do proprio texto. O clipe de
  // texto vira um PNG do tamanho da tela inteira, entao girar o PNG depois
  // rodaria o texto em torno do centro da TELA — nao do texto.
  const rot = clip.rotate ?? 0
  const rotated = rot % 360 !== 0
  if (rotated) {
    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate((rot * Math.PI) / 180)
    ctx.translate(-cx, -cy)
  }

  // Optional background box.
  if (t.bgColor) {
    const padX = fontSize * 0.4
    const padY = fontSize * 0.25
    ctx.fillStyle = t.bgColor
    ctx.fillRect(cx - maxW / 2 - padX, cy - totalH / 2 - padY, maxW + padX * 2, totalH + padY * 2)
  }

  let anchorX = cx
  if (t.align === 'left') {
    ctx.textAlign = 'left'
    anchorX = cx - maxW / 2
  } else if (t.align === 'right') {
    ctx.textAlign = 'right'
    anchorX = cx + maxW / 2
  } else {
    ctx.textAlign = 'center'
  }

  ;(ctx as any).letterSpacing = t.letterSpacing ? `${t.letterSpacing * fontSize}px` : '0px'

  // Filete dourado acima do bloco (largura 70% da maior linha)
  if (t.ruleAbove) {
    const { thick, gap } = ruleMetrics(fontSize)
    const rw = maxW * 0.7
    const rx = cx - rw / 2
    const ry = cy - totalH / 2 - gap - thick
    const g = ctx.createLinearGradient(rx, 0, rx + rw, 0)
    g.addColorStop(0, 'rgba(217,180,90,0)')
    g.addColorStop(0.5, '#d9b45a')
    g.addColorStop(1, 'rgba(217,180,90,0)')
    ctx.save()
    ctx.shadowColor = 'rgba(0,0,0,0.6)'
    ctx.shadowOffsetX = 0
    ctx.shadowOffsetY = 1
    ctx.shadowBlur = 0
    ctx.fillStyle = g
    ctx.fillRect(rx, ry, rw, thick)
    ctx.restore()
  }

  const stops = t.fill === 'silver' || t.fill === 'gold' ? TEXT_FILLS[t.fill] : null
  const lw = Math.max(1, fontSize * (t.strokeRel ?? 0.14))
  const shadows = t.shadow
    ? [
        { oy: fontSize * 0.045, blur: 0, c: 'rgba(0,0,0,0.9)' },
        { oy: fontSize * 0.09, blur: fontSize * 0.22, c: 'rgba(0,0,0,0.75)' }
      ]
    : []

  lines.forEach((ln, i) => {
    const y = cy - totalH / 2 + lineHeight / 2 + i * lineHeight
    let fillStyle: string | CanvasGradient = t.color
    if (stops) {
      const g = ctx.createLinearGradient(0, y - fontSize * 0.5, 0, y + fontSize * 0.5)
      for (const [p, c] of stops) g.addColorStop(p, c)
      fillStyle = g
    }
    // passes de sombra: contorno + preenchimento desenhados COM sombra (a uniao
    // vira a silhueta, como o drop-shadow do preview), depois o desenho limpo
    for (const sh of shadows) {
      ctx.save()
      ctx.shadowColor = sh.c
      ctx.shadowOffsetX = 0
      ctx.shadowOffsetY = sh.oy
      ctx.shadowBlur = sh.blur
      if (t.outline) {
        ctx.lineWidth = lw
        ctx.strokeStyle = textStrokeColor(t.fill)
        ctx.lineJoin = 'round'
        ctx.strokeText(ln, anchorX, y)
      }
      ctx.fillStyle = fillStyle
      ctx.fillText(ln, anchorX, y)
      ctx.restore()
    }
    if (t.outline) {
      ctx.lineWidth = lw
      ctx.strokeStyle = textStrokeColor(t.fill)
      ctx.lineJoin = 'round'
      ctx.strokeText(ln, anchorX, y)
    }
    ctx.fillStyle = fillStyle
    ctx.fillText(ln, anchorX, y)
  })
  ;(ctx as any).letterSpacing = '0px'

  if (rotated) ctx.restore()
}

// Rasterize a text clip to a transparent PNG and persist it to a temp file.
// Returns the temp file path for ffmpeg to overlay.
export async function rasterizeText(clip: Clip, W: number, H: number): Promise<string> {
  // garante que a fonte do clipe esteja carregada antes de medir/desenhar
  if (clip.text) {
    const t = clip.text
    const fs = `${t.italic ? 'italic ' : ''}${t.bold ? '700' : '400'} 100px ${t.fontFamily}`
    try {
      await document.fonts.load(fs, t.content || 'A')
      await document.fonts.ready
    } catch {
      /* segue com a fonte de reserva */
    }
  }
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')!
  drawTextClip(ctx, clip, W, H)
  const dataUrl = canvas.toDataURL('image/png')
  const base64 = dataUrl.split(',')[1]
  return window.api.writeTempPng(base64)
}
