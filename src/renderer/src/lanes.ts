import { nanoid } from 'nanoid'
import type { Clip, Track } from './types'

// A recording lands EXACTLY on the playhead. When the preferred lane is already
// busy anywhere in [start, start+dur) we use another free lane of the same kind
// (creating one if every lane is occupied) instead of sliding the take FORWARD
// to the next gap — sliding forward is what used to dump every take at the end
// of the timeline. Nothing already on the timeline moves.
// New video lanes go on top (index 0 is topmost); new audio lanes go last.
export function freeLane(
  kind: 'video' | 'audio',
  tracks: Track[],
  clips: Pick<Clip, 'trackId' | 'start' | 'duration'>[],
  start: number,
  dur: number,
  opts: { exclude?: string[]; prefer?: string | null; from?: 'top' | 'bottom' } = {}
): { trackId: string; tracks: Track[] } {
  const eps = 1e-3
  const busy = (id: string): boolean =>
    clips.some(
      (c) => c.trackId === id && c.start < start + dur - eps && c.start + c.duration > start + eps
    )
  const lanes = tracks.filter((t) => t.kind === kind)
  let order = opts.from === 'bottom' ? [...lanes].reverse() : lanes
  const pref = opts.prefer ? lanes.find((t) => t.id === opts.prefer) : undefined
  if (pref) order = [pref, ...order.filter((t) => t.id !== pref.id)]
  for (const t of order) {
    if (opts.exclude?.includes(t.id)) continue
    if (!busy(t.id)) return { trackId: t.id, tracks }
  }
  if (kind === 'audio') {
    const t: Track = { id: nanoid(6), name: `Áudio ${lanes.length + 1}`, kind: 'audio' }
    return { trackId: t.id, tracks: [...tracks, t] }
  }
  const t: Track = { id: nanoid(6), name: `Vídeo ${lanes.length + 1}`, kind: 'video' }
  return { trackId: t.id, tracks: [t, ...tracks] }
}
