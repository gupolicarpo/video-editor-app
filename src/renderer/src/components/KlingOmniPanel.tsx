import { useEffect, useMemo, useState } from 'react'
import { nanoid } from 'nanoid'
import { useEditor } from '../store'

type OmniModel = 'kling-3.0-omni' | 'kling-o1'
type Res = '720p' | '1080p'
type Src = 'element' | 'create' | 'photo'
type El = { name: string; id: string }

const MAX: Record<OmniModel, number> = { 'kling-3.0-omni': 15.5, 'kling-o1': 10 }
const RATE: Record<Res, number> = { '720p': 0.126, '1080p': 0.168 }
const LS_KEY = 'klingOmniPrompt2'

// O texto guardado usa {AVATAR}; a caixa mostra a marcação real (@image_1 ou
// @avatar) conforme a fonte escolhida, e a frase do fundo é montada à parte.
const DEFAULT_PROMPT =
  "Edit the supplied source video @video_1 only. Replace the man speaking in @video_1 with the exact person shown in the reference image {AVATAR}. The result must clearly be the person from {AVATAR}, not the original man: copy {AVATAR}'s exact face, facial structure, eyes, nose, skin tone and age, salt-and-pepper full beard, black ribbed knit beanie with folded brim, silver hoop earrings, and plain black crew-neck shirt. Maintain realistic natural integration while retaining the source video's lighting on the subject, camera position and framing. Keep the original video performance completely unchanged as closely as possible: speech timing, mouth movements, lip synchronization, facial expressions, blinking, head movements, body gestures, frame rate, pacing and total duration. Retain the original audio track unchanged: exact original spoken dialogue, original voice and original timing. Do not regenerate, paraphrase, add or remove any speech. Change only the man's appearance/identity and background; preserve everything else. Single uninterrupted realistic talking-head shot. No music, subtitles, additional voices, camera movement or camera cuts."

const avatarTok = (src: string): string => (src === 'element' ? '@avatar' : '@image_1')
const resolvePrompt = (tpl: string, src: string): string => tpl.replace(/\{AVATAR\}/g, avatarTok(src))
const unresolvePrompt = (text: string, src: string): string =>
  text.replace(src === 'element' ? /@avatar\b/g : /@image_1\b/g, '{AVATAR}')
const bgLine = (src: string, hasBg: boolean): string =>
  hasBg
    ? `Replace the source video's background with the background shown in ${src === 'element' ? '@image_1' : '@image_2'}.`
    : `Replace the source video's background with the smooth matte warm taupe-brown studio background shown behind the person in ${avatarTok(src)}.`

function loadPrompt(): string {
  try {
    return localStorage.getItem(LS_KEY) || DEFAULT_PROMPT
  } catch {
    return DEFAULT_PROMPT
  }
}

// Kling Omni: troca avatar/fundo dos clipes de vídeo selecionados, mantendo o áudio original.
export function KlingOmniPanel({ onOpenSettings }: { onOpenSettings: () => void }): JSX.Element {
  const addMedia = useEditor((s) => s.addMedia)
  const clips = useEditor((s) => s.clips)
  const media = useEditor((s) => s.media)
  const selectedClipIds = useEditor((s) => s.selectedClipIds)
  const selectedClipId = useEditor((s) => s.selectedClipId)

  const [model, setModel] = useState<OmniModel>('kling-3.0-omni')
  const [res, setRes] = useState<Res>('720p')
  const [src, setSrc] = useState<Src>('element')
  const [elements, setElements] = useState<El[]>([])
  const [elementId, setElementId] = useState('')
  const [frontal, setFrontal] = useState('')
  const [extras, setExtras] = useState<string[]>([''])
  const [elName, setElName] = useState('MyAvatar')
  const [photo, setPhoto] = useState('')
  const [bg, setBg] = useState('')
  const [prompt, setPrompt] = useState(loadPrompt)
  const [hasKeys, setHasKeys] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [errs, setErrs] = useState<string[]>([])

  const images = media.filter((m) => m.type === 'image')

  const targets = useMemo(() => {
    const ids = selectedClipIds.length ? selectedClipIds : selectedClipId ? [selectedClipId] : []
    return clips
      .filter((c) => ids.includes(c.id) && c.type === 'video')
      .map((c) => {
        const m = media.find((x) => x.id === c.mediaId)
        const dur = c.duration * (c.speed || 1)
        return { clip: c, media: m, dur }
      })
      .filter((t) => !!t.media)
  }, [clips, media, selectedClipIds, selectedClipId])

  const totalSec = targets.reduce((a, t) => a + t.dur, 0)
  const totalUsd = +(totalSec * RATE[res]).toFixed(2)

  async function refresh(): Promise<void> {
    const s: any = await window.api.getSettings()
    setHasKeys(!!s.klingApiKey || (!!s.klingAccessKey && !!s.klingSecretKey))
    const saved: El[] = s.klingElements || []
    const r = await window.api.klingListElements()
    if (!r.ok && r.error) setErrs([r.error])
    const merged = [...saved]
    for (const e of r.elements || []) if (!merged.some((x) => x.id === e.id)) merged.push(e)
    setElements(merged)
    setElementId((cur) => cur || merged[0]?.id || '')
  }

  useEffect(() => {
    void refresh()
    const off = window.api.onAiProgress((p) => setStatus(p.message))
    return off
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    try {
      localStorage.setItem(LS_KEY, prompt)
    } catch {
      /* ignore */
    }
  }, [prompt])

  const pathOf = (id: string): string => media.find((m) => m.id === id)?.path || ''

  function ImgSelect({ value, onChange, allowNone }: { value: string; onChange: (v: string) => void; allowNone?: boolean }): JSX.Element {
    return (
      <div className="ls-pick">
        <select value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">{allowNone ? '— nenhuma —' : '— escolha —'}</option>
          {images.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        {value && pathOf(value) && (
          <img src={window.api.mediaUrl(pathOf(value))} alt="" style={{ height: 40, borderRadius: 4, marginLeft: 6 }} />
        )}
      </div>
    )
  }

  async function createElement(): Promise<void> {
    setErrs([])
    if (!frontal) return setErrs(['Escolha a imagem frontal.'])
    const extraPaths = extras.map(pathOf).filter(Boolean)
    if (!extraPaths.length) return setErrs(['Escolha ao menos 1 imagem lateral/extra.'])
    setBusy(true)
    setStatus('Criando elemento no Kling…')
    try {
      const r = await window.api.klingCreateElement({ name: elName || 'MyAvatar', frontalPath: pathOf(frontal), extraPaths })
      if (!r.ok || !r.element) return setErrs([r.error || 'Falha ao criar o elemento.'])
      await refresh()
      setElementId(r.element.id)
      setSrc('element')
      setStatus(`✅ Elemento "${r.element.name}" criado.`)
    } finally {
      setBusy(false)
    }
  }

  async function run(): Promise<void> {
    setErrs([])
    if (!hasKeys) {
      setErrs(['Configure a Kling API Key em ⚙ Configurações.'])
      onOpenSettings()
      return
    }
    if (!targets.length) return setErrs(['Selecione ao menos um clipe de vídeo na timeline.'])
    if (src === 'element' && !elementId) return setErrs(['Escolha um Elemento do Kling.'])
    if (src === 'photo' && !photo) return setErrs(['Escolha a foto do avatar.'])
    if (src === 'create') return setErrs(['Crie o elemento primeiro (botão Criar) ou escolha outra fonte.'])
    const bad = targets.filter((t) => t.dur < 3 || t.dur > MAX[model])
    if (bad.length) return setErrs([`${bad.length} clipe(s) fora de 3–${MAX[model]}s. Ajuste o corte ou o modelo.`])

    const imgs: { path: string; id: string }[] = []
    if (src === 'photo') imgs.push({ path: pathOf(photo), id: 'image_1' })
    if (bg) imgs.push({ path: pathOf(bg), id: imgs.length ? 'image_2' : 'image_1' })
    const finalPrompt = resolvePrompt(prompt, src) + ' ' + bgLine(src, !!bg)

    setBusy(true)
    const failures: string[] = []
    const st = useEditor.getState
    for (let i = 0; i < targets.length; i++) {
      const t = targets[i]
      const tag = `Clipe ${i + 1}/${targets.length}`
      const estimatedUsd = +(t.dur * RATE[res]).toFixed(2)
      let reserve = await window.api.budgetReserve({ tool: 'kling:omni', operation: 'kling_omni_edit', estimatedUsd })
      if (reserve.needApproval) {
        if (!confirm(`${tag}: ${reserve.reason}\n\nProsseguir?`)) {
          failures.push(`${tag}: cancelado.`)
          continue
        }
        reserve = await window.api.budgetReserve({ tool: 'kling:omni', operation: 'kling_omni_edit', estimatedUsd, approved: true })
      }
      if (!reserve.ok) {
        failures.push(`${tag}: ${reserve.reason || 'bloqueado pelo orçamento.'}`)
        continue
      }
      setStatus(`${tag}: iniciando…`)
      try {
        const r = await window.api.klingOmniEdit({
          videoPath: t.media!.path,
          inPoint: t.clip.inPoint,
          duration: t.dur,
          model,
          resolution: res,
          prompt: finalPrompt,
          images: imgs,
          elementId: src === 'element' ? elementId : undefined
        })
        await window.api.budgetReconcile({ entryId: reserve.entryId, actualUsd: estimatedUsd, success: !!r.ok })
        if (!r.ok || !r.path) {
          failures.push(`${tag}: ${r.error || 'falha na geração.'}`)
          continue
        }
        const meta = await window.api.probe(r.path)
        const newId = nanoid(8)
        addMedia({
          id: newId,
          name: r.path.split(/[\\/]/).pop() || 'kling-omni.mp4',
          path: r.path,
          type: meta.type,
          duration: meta.duration,
          width: meta.width,
          height: meta.height,
          hasAudio: meta.hasAudio,
          hasVideo: meta.hasVideo,
          fps: meta.fps
        })
        // áudio original fica intacto: separa numa faixa de áudio antes de trocar o vídeo
        const s = st()
        const already = s.clips.some((c) => c.type === 'audio' && c.detachedFromClipId === t.clip.id)
        if (t.media!.hasAudio && !already) st().detachAudio(t.clip.id)
        st().updateClip(t.clip.id, { mediaId: newId, inPoint: 0 })
        setStatus(`✅ ${tag} concluído.`)
      } catch (e: any) {
        await window.api.budgetReconcile({ entryId: reserve.entryId, actualUsd: 0, success: false })
        failures.push(`${tag}: ${e?.message || String(e)}`)
      }
    }
    setErrs(failures)
    setBusy(false)
  }

  return (
    <div className="kling-panel">
      <div className="insp-section">🎭 Kling Omni — trocar avatar/fundo</div>
      <p className="hint" style={{ marginTop: -4 }}>
        Edita os clipes de vídeo selecionados (já cortados) e mantém o áudio original. {!hasKeys && '⚠️ Falta a API Key.'}
      </p>

      <div className="hint">
        {targets.length === 0 && 'Nenhum clipe de vídeo selecionado.'}
        {targets.map((t) => {
          const out = t.dur < 3 || t.dur > MAX[model]
          return (
            <div key={t.clip.id} style={out ? { color: '#e66' } : undefined}>
              {t.media!.name} — {t.dur.toFixed(1)}s{out && ` ⚠️ fora de 3–${MAX[model]}s`}
            </div>
          )
        })}
      </div>

      <div className="ai-row">
        <label className="field small">
          Modelo
          <select value={model} onChange={(e) => setModel(e.target.value as OmniModel)}>
            <option value="kling-3.0-omni">3.0 Omni (3–15,5s)</option>
            <option value="kling-o1">O1 (3–10s)</option>
          </select>
        </label>
        <label className="field small">
          Resolução
          <select value={res} onChange={(e) => setRes(e.target.value as Res)}>
            <option value="720p">720p</option>
            <option value="1080p">1080p</option>
          </select>
        </label>
      </div>

      <div className="provider-switch">
        <button className={src === 'element' ? 'seg active' : 'seg'} onClick={() => setSrc('element')}>
          Elemento do Kling
        </button>
        <button className={src === 'create' ? 'seg active' : 'seg'} onClick={() => setSrc('create')}>
          Criar Elemento
        </button>
        <button className={src === 'photo' ? 'seg active' : 'seg'} onClick={() => setSrc('photo')}>
          Só a foto
        </button>
      </div>

      {src === 'element' && (
        <div className="ls-pick">
          <select value={elementId} onChange={(e) => setElementId(e.target.value)}>
            <option value="">— escolha —</option>
            {elements.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name} ({e.id})
              </option>
            ))}
          </select>
          <button className="btn btn-sec" onClick={() => void refresh()} disabled={busy}>
            Atualizar lista
          </button>
        </div>
      )}

      {src === 'create' && (
        <>
          <label className="field small">
            Nome (até 20 caracteres)
            <input value={elName} maxLength={20} onChange={(e) => setElName(e.target.value)} />
          </label>
          <div className="hint">Imagem frontal (obrigatória)</div>
          <ImgSelect value={frontal} onChange={setFrontal} />
          <div className="hint">Imagens laterais/extras (1 a 3)</div>
          {extras.map((v, i) => (
            <ImgSelect key={i} value={v} onChange={(x) => setExtras(extras.map((o, j) => (j === i ? x : o)))} />
          ))}
          {extras.length < 3 && (
            <button className="btn btn-sec" onClick={() => setExtras([...extras, ''])}>
              + imagem
            </button>
          )}
          <button className="btn btn-primary full" onClick={createElement} disabled={busy}>
            Criar
          </button>
        </>
      )}

      {src === 'photo' && (
        <>
          <div className="hint">Foto frontal do avatar (enviada como @image_1)</div>
          <ImgSelect value={photo} onChange={setPhoto} />
        </>
      )}

      <div className="hint">Fundo (opcional)</div>
      <ImgSelect value={bg} onChange={setBg} allowNone />
      {!bg && <p className="hint">Sem fundo escolhido: o prompt usa o fundo do retrato do avatar.</p>}

      <label className="field">
        Prompt — {avatarTok(src)} = {src === 'element' ? 'o Elemento escolhido' : 'a foto do avatar'}
        <textarea
          rows={8}
          value={resolvePrompt(prompt, src)}
          onChange={(e) => setPrompt(unresolvePrompt(e.target.value, src))}
        />
      </label>
      <p className="hint">Frase do fundo (automática): {bgLine(src, !!bg)}</p>
      <button className="btn btn-sec" onClick={() => setPrompt(DEFAULT_PROMPT)}>
        Restaurar prompt padrão
      </button>

      <div className="hint">
        Custo estimado: US$ {totalUsd.toFixed(2)} ({totalSec.toFixed(1)} s × US$ {RATE[res]}/s)
      </div>
      <button className="btn btn-primary full" onClick={run} disabled={busy || !targets.length}>
        {busy ? 'Processando…' : '🎭 Gerar'}
      </button>
      {status && <div className="ai-status">{status}</div>}
      {errs.map((e, i) => (
        <div key={i} className="ai-error">
          {e}
        </div>
      ))}
    </div>
  )
}
