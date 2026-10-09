import type { Clip } from './types'

export interface RippleFollower {
  id: string
  start: number
}

// Follow only the uninterrupted chain after this clip. Intentional gaps later
// on the same track must stay where the editor put them.
// Um clipe TRAVADO (clip.locked) encerra a cadeia: ele não se move, e nada
// depois dele é puxado — senão o que vem atrás atropelaria a seção travada.
export function findRippleFollowers(clips: Clip[], target: Clip, tolerance = 0.05): RippleFollower[] {
  const sorted = clips
    .filter((c) => c.id !== target.id && c.trackId === target.trackId && c.start >= target.start + target.duration - tolerance)
    .sort((a, b) => a.start - b.start)

  const followers: RippleFollower[] = []
  let edge = target.start + target.duration
  for (const clip of sorted) {
    if (Math.abs(clip.start - edge) > tolerance) break
    if (clip.locked) break
    followers.push({ id: clip.id, start: clip.start })
    edge = clip.start + clip.duration
  }
  return followers
}

// ---------------------------------------------------------------------------
// Fechamento de buraco ao apagar, respeitando o CADEADO.
//
// Apagar um trecho puxa para a esquerda os clipes seguintes da MESMA faixa
// (comportamento de sempre). Um clipe travado funciona como parede: ele fica
// onde está, e tudo que vem depois dele na faixa também fica. É isso que deixa
// uma seção já montada e sincronizada no lugar enquanto se corta antes dela.
// ---------------------------------------------------------------------------
export interface RemovedSpan {
  trackId: string
  start: number
  end: number
}

export function closeGaps(clips: Clip[], spans: RemovedSpan[], tolerance = 0.001): Clip[] {
  if (spans.length === 0) return clips
  // primeira parede (clipe travado) de cada faixa depois de cada buraco
  const parede = (r: RemovedSpan): number => {
    let p = Infinity
    for (const k of clips) {
      if (k.locked && k.trackId === r.trackId && k.start >= r.end - tolerance && k.start < p) p = k.start
    }
    return p
  }
  const paredes = new Map(spans.map((r) => [r, parede(r)]))
  return clips.map((c) => {
    if (c.locked) return c
    let shift = 0
    for (const r of spans) {
      if (r.trackId !== c.trackId || c.start < r.end - tolerance) continue
      if (c.start >= (paredes.get(r) ?? Infinity) - tolerance) continue // atrás da parede: não anda
      shift += r.end - r.start
    }
    return shift > 0 ? { ...c, start: Math.max(0, c.start - shift) } : c
  })
}
