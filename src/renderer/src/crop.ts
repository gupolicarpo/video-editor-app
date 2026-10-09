// Recorte de bordas com proporção: o usuário escolhe 9:16 (Reels), 1:1 etc.
// POR CLIPE, sem mexer no formato do projeto. Frações removidas de cada lado,
// como o motor (`cropChain`) espera. Nada é esticado: a área recortada é
// enquadrada no tamanho real.
export interface Crop {
  l: number
  r: number
  t: number
  b: number
}

export const CROP_ASPECTS: Array<{ label: string; v: number }> = [
  { label: '9:16', v: 9 / 16 },
  { label: '4:5', v: 4 / 5 },
  { label: '1:1', v: 1 },
  { label: '4:3', v: 4 / 3 },
  { label: '16:9', v: 16 / 9 }
]

const MAX = 0.9 // o motor não aceita tirar mais de 90% de um eixo

// Recorte centrado que deixa a fonte na proporção `aspect` (largura/altura).
// Mantém o deslocamento que o usuário já tinha e só ajusta o eixo que sobra.
export function cropParaAspecto(srcW: number, srcH: number, aspect: number, atual?: Crop): Crop {
  const cr = atual ?? { l: 0, r: 0, t: 0, b: 0 }
  const aSrc = srcW / srcH
  if (aSrc > aspect) {
    // fonte mais larga que o alvo (16:9 -> 9:16): corta as laterais
    const manter = aspect / aSrc
    const sobra = Math.min(MAX, 1 - manter)
    const centro = cr.l + (1 - cr.l - cr.r) / 2
    let l = Math.max(0, Math.min(sobra, centro - manter / 2))
    const r = Math.max(0, sobra - l)
    l = Math.max(0, sobra - r)
    return { l, r, t: 0, b: 0 }
  }
  const manter = aSrc / aspect
  const sobra = Math.min(MAX, 1 - manter)
  const centro = cr.t + (1 - cr.t - cr.b) / 2
  let t = Math.max(0, Math.min(sobra, centro - manter / 2))
  const b = Math.max(0, sobra - t)
  t = Math.max(0, sobra - b)
  return { l: 0, r: 0, t, b }
}

// Depois de mover UM lado, refaz o eixo oposto (centrado onde estava) para a
// área continuar em `aspect`. Se não couber, encolhe o lado que foi movido.
export function travaAspecto(
  cr: Crop,
  side: 'n' | 's' | 'e' | 'w',
  aspect: number,
  srcW: number,
  srcH: number
): Crop {
  if (!aspect || !srcW || !srcH) return cr
  let { l, r, t, b } = cr
  if (side === 'e' || side === 'w') {
    let keepW = 1 - l - r
    let keepH = (keepW * srcW) / (aspect * srcH)
    if (keepH > 1) {
      keepH = 1
      keepW = (aspect * srcH) / srcW
      if (side === 'w') l = 1 - r - keepW
      else r = 1 - l - keepW
    }
    const cy = t + (1 - t - b) / 2
    t = cy - keepH / 2
    b = 1 - cy - keepH / 2
    if (t < 0) {
      b += t
      t = 0
    }
    if (b < 0) {
      t += b
      b = 0
    }
  } else {
    let keepH = 1 - t - b
    let keepW = (keepH * srcH * aspect) / srcW
    if (keepW > 1) {
      keepW = 1
      keepH = srcW / (srcH * aspect)
      if (side === 'n') t = 1 - b - keepH
      else b = 1 - t - keepH
    }
    const cx = l + (1 - l - r) / 2
    l = cx - keepW / 2
    r = 1 - cx - keepW / 2
    if (l < 0) {
      r += l
      l = 0
    }
    if (r < 0) {
      l += r
      r = 0
    }
  }
  const c = (v: number): number => Math.max(0, Math.min(MAX, v))
  return { l: c(l), r: c(r), t: c(t), b: c(b) }
}
