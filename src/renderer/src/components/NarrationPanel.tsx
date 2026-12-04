import { useEffect, useState } from 'react'
import { nanoid } from 'nanoid'
import { useEditor } from '../store'

const LS_KEY = 'vedit.narracao.v1'

const MODELS: Array<{ id: string; label: string }> = [
  { id: 'eleven_multilingual_v2', label: 'Multilingual v2 (padrão)' },
  { id: 'eleven_v3', label: 'Eleven v3' },
  { id: 'eleven_turbo_v2_5', label: 'Turbo v2.5' },
  { id: 'eleven_flash_v2_5', label: 'Flash v2.5' }
]

interface Prefs {
  voiceId: string
  modelId: string
  stability: number
  similarity: number
  style: number
  speed: number
}

const DEFAULTS: Prefs = {
  voiceId: '',
  modelId: 'eleven_multilingual_v2',
  stability: 0.63,
  similarity: 0.75,
  style: 0.1,
  speed: 1.0
}

function loadPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(LS_KEY)
    if (raw) return { ...DEFAULTS, ...(JSON.parse(raw) as Partial<Prefs>) }
  } catch {
    /* prefs are optional */
  }
  return DEFAULTS
}

function savePrefs(p: Prefs): void {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(p))
  } catch {
    /* prefs are optional */
  }
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  onChange
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  onChange: (v: number) => void
}): JSX.Element {
  return (
    <label style={{ display: 'block', margin: '6px 0' }}>
      <span style={{ fontSize: 12 }}>
        {label}: {value.toFixed(2)}
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        style={{ width: '100%' }}
      />
    </label>
  )
}

export function NarrationPanel({ onOpenSettings }: { onOpenSettings: () => void }): JSX.Element {
  const addMedia = useEditor((s) => s.addMedia)
  const commit = useEditor((s) => s.commit)
  const clips = useEditor((s) => s.clips)
  const selectedClipIds = useEditor((s) => s.selectedClipIds)
  const selectedClipId = useEditor((s) => s.selectedClipId)

  const [text, setText] = useState('')
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs)
  const [voices, setVoices] = useState<Array<{ id: string; name: string; category: string }>>([])
  const [saldo, setSaldo] = useState<number | null>(null)
  const [semChave, setSemChave] = useState(false)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [done, setDone] = useState('')

  const patch = (p: Partial<Prefs>): void => {
    setPrefs((cur) => {
      const n = { ...cur, ...p }
      savePrefs(n)
      return n
    })
  }

  const lerSaldo = (): void => {
    void window.api.elevenBalance().then((b) => {
      setSemChave(!b.ok && /sem chave/i.test(b.error || ''))
      setSaldo(b.ok ? (b.remaining ?? null) : null)
    })
  }

  useEffect(() => {
    lerSaldo()
    window.api.elevenVoices().then((r) => {
      if (!r.ok || !r.voices) {
        if (!/sem chave/i.test(r.error || '')) setErr(`Não consegui listar as vozes: ${r.error}`)
        return
      }
      const list = r.voices
      if (!list.length) setErr('O ElevenLabs devolveu a lista de vozes vazia — cole o ID da voz no campo abaixo.')
      setVoices(list)
      setPrefs((cur) => {
        if (cur.voiceId && list.some((v) => v.id === cur.voiceId)) return cur
        const will = list.find((v) => /^will/i.test(v.name)) ?? list[0]
        if (!will) return cur
        const n = { ...cur, voiceId: will.id }
        savePrefs(n)
        return n
      })
    }).catch((e: unknown) => setErr(`Não consegui listar as vozes: ${(e as Error)?.message ?? e}`))
  }, [])

  const selAudio = (() => {
    const ids = selectedClipIds.length ? selectedClipIds : selectedClipId ? [selectedClipId] : []
    if (ids.length !== 1) return null
    const c = clips.find((x) => x.id === ids[0])
    return c && c.type === 'audio' ? c : null
  })()

  async function gerar(substituir: boolean): Promise<void> {
    setErr('')
    setDone('')
    setBusy('Gerando a narração no ElevenLabs…')
    try {
      const res = await window.api.elevenTts({
        text,
        voiceId: prefs.voiceId,
        modelId: prefs.modelId,
        stability: prefs.stability,
        similarity: prefs.similarity,
        style: prefs.style,
        speed: prefs.speed
      })
      if (!res.ok || !res.mediaPath) {
        setErr(res.error || 'Falhou sem mensagem — verifique sua conexão e a chave.')
        return
      }
      setBusy('Colocando na timeline…')
      const meta = await window.api.probe(res.mediaPath)
      const id = nanoid(8)
      addMedia({
        id,
        name: res.mediaPath.split(/[\\/]/).pop() || 'narracao',
        path: res.mediaPath,
        type: meta.type,
        duration: meta.duration,
        width: meta.width,
        height: meta.height,
        hasAudio: meta.hasAudio,
        hasVideo: meta.hasVideo,
        fps: meta.fps
      })
      const st = useEditor.getState()
      const dur = meta.duration || 3
      let trackId: string
      let start: number
      let oldId: string | null = null
      // Replace: same start as the old clip, but on a FREE audio track — the old
      // clip stays (silenced) on its own track, and two clips must never overlap
      // on one track.
      if (substituir && selAudio) oldId = selAudio.id
      start = substituir && selAudio ? selAudio.start : Math.max(0, st.playhead)
      {
        const free = (tid: string): boolean =>
          !st.clips.some((c) => c.trackId === tid && c.start < start + dur - 0.001 && c.start + c.duration > start + 0.001)
        const found = st.tracks.find((t) => t.kind === 'audio' && !t.locked && !t.muted && free(t.id))
        if (found) trackId = found.id
        else {
          st.addTrack('audio')
          const aud = useEditor.getState().tracks.filter((t) => t.kind === 'audio')
          trackId = aud[aud.length - 1].id
        }
      }
      st.addClip(id, trackId, start)
      if (oldId) useEditor.getState().updateClip(oldId, { volume: 0 })
      commit()
      setDone(
        oldId
          ? '✓ Narração colocada no mesmo ponto; o clipe antigo ficou mudo (Ctrl+Z desfaz).'
          : '✓ Narração colocada na agulha (Ctrl+Z desfaz).'
      )
      lerSaldo()
    } catch (e) {
      setErr(`Erro inesperado: ${(e as Error).message}`)
    } finally {
      setBusy('')
    }
  }

  const vazio = !text.trim() || !prefs.voiceId

  return (
    <div style={{ padding: 10 }}>
      {semChave ? (
        <p className="ai-error">
          ⚠ Falta a chave do ElevenLabs.{' '}
          <button onClick={onOpenSettings}>Abrir ⚙ Configurações</button>
        </p>
      ) : (
        <p style={{ fontSize: 12, opacity: 0.8 }}>
          custa ~{text.length} caracteres · saldo {saldo === null ? '…' : saldo.toLocaleString('pt-BR')}
        </p>
      )}
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={8}
        placeholder="Digite o texto da narração…"
        style={{ width: '100%', boxSizing: 'border-box' }}
      />
      <div style={{ fontSize: 11, opacity: 0.7 }}>{text.length} caracteres</div>

      <label style={{ display: 'block', margin: '8px 0 4px', fontSize: 12 }}>Voz</label>
      <select
        value={prefs.voiceId}
        onChange={(e) => patch({ voiceId: e.target.value })}
        style={{ width: '100%' }}
      >
        {voices.length === 0 && <option value="">(sem vozes)</option>}
        {voices.map((v) => (
          <option key={v.id} value={v.id}>
            {v.name}
            {v.category ? ` · ${v.category}` : ''}
          </option>
        ))}
      </select>
      <input
        value={prefs.voiceId}
        onChange={(e) => patch({ voiceId: e.target.value.trim() })}
        placeholder="ou cole o ID da voz (elevenlabs.io → Voices → ⋯ → Copy voice ID)"
        style={{ width: '100%', marginTop: 4, fontSize: 11 }}
      />

      <label style={{ display: 'block', margin: '8px 0 4px', fontSize: 12 }}>Modelo</label>
      <select value={prefs.modelId} onChange={(e) => patch({ modelId: e.target.value })} style={{ width: '100%' }}>
        {MODELS.map((m) => (
          <option key={m.id} value={m.id}>
            {m.label}
          </option>
        ))}
      </select>

      <Slider label="Estabilidade" value={prefs.stability} min={0} max={1} step={0.01} onChange={(v) => patch({ stability: v })} />
      <Slider label="Similaridade" value={prefs.similarity} min={0} max={1} step={0.01} onChange={(v) => patch({ similarity: v })} />
      <Slider label="Estilo" value={prefs.style} min={0} max={1} step={0.01} onChange={(v) => patch({ style: v })} />
      <Slider label="Velocidade" value={prefs.speed} min={0.7} max={1.2} step={0.01} onChange={(v) => patch({ speed: v })} />

      <button
        className="btn-primary"
        disabled={!!busy || vazio}
        onClick={() => void gerar(false)}
        style={{ width: '100%', marginTop: 8 }}
      >
        {busy || 'Gerar e pôr na agulha'}
      </button>
      <button
        disabled={!!busy || vazio || !selAudio}
        onClick={() => void gerar(true)}
        style={{ width: '100%', marginTop: 6 }}
        title="Coloca a nova narração no início do clipe de áudio selecionado e deixa o antigo mudo"
      >
        Substituir clipe selecionado
      </button>
      {err && <div className="ai-error">{err}</div>}
      {done && <p style={{ fontSize: 12 }}>{done}</p>}
    </div>
  )
}
