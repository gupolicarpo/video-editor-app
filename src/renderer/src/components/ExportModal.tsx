import { useEffect, useMemo, useState } from 'react'
import { useEditor } from '../store'
import { rasterizeText } from '../textRender'
import { analyzeTimeline, VERDICT_LABEL } from '../quality'
import { clipVolumeGain, trackVolumeGain } from '../../../shared/audio'

const PRESETS = [
  { label: '1080p 16:9', w: 1920, h: 1080 },
  { label: '720p 16:9', w: 1280, h: 720 },
  { label: '1080×1920 9:16 (Reels/Shorts)', w: 1080, h: 1920 },
  { label: '1080×1080 1:1', w: 1080, h: 1080 }
]

export function ExportModal({ onClose }: { onClose: () => void }): JSX.Element {
  const store = useEditor()
  const [w, setW] = useState(store.projectW)
  const [h, setH] = useState(store.projectH)
  const [fps, setFps] = useState(store.projectFps)
  const [rendering, setRendering] = useState(false)
  const [percent, setPercent] = useState(0)
  const [done, setDone] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [review, setReview] = useState<string[] | null>(null)
  const [outputPath, setOutputPath] = useState('')
  // exportação de faixas de áudio separadas (stems)
  const [stemSel, setStemSel] = useState<Set<string>>(new Set())
  const [stemBusy, setStemBusy] = useState('')
  const [stemFiles, setStemFiles] = useState<string[]>([])
  const [stemErr, setStemErr] = useState('')
  // "Salvar também as faixas separadas": fica DENTRO do fluxo normal de exportar
  // (destino + Renderizar). Como botão à parte, lá embaixo, ninguém achava — o
  // usuário exportou um MP4 chamado "stems_dividido" e saiu tudo mixado.
  const [separar, setSeparar] = useState<boolean>(() => {
    try {
      return localStorage.getItem('export.separar') === '1'
    } catch {
      return false
    }
  })
  const [pastaFaixas, setPastaFaixas] = useState('')
  const faixasAudio = store.tracks
    .filter((t) => t.kind === 'audio')
    .map((t) => ({ t, n: store.clips.filter((c) => c.trackId === t.id && c.type === 'audio').length }))

  useEffect(() => {
    return window.api.onStemProgress(({ index, total, pct }) =>
      setStemBusy(`Exportando áudio ${index + 1} de ${total}… ${Math.round(pct * 100)}%`)
    )
  }, [])

  // Todas as faixas que têm som: as de áudio, e as de vídeo cujos clipes têm
  // áudio audível (o som do jogo, por exemplo). Usado em "exportar tudo separado".
  function stemsDeTudo(st: ReturnType<typeof useEditor.getState>): Array<{ name: string; clips: unknown[] }> {
    const out: Array<{ name: string; clips: unknown[] }> = []
    for (const t of st.tracks) {
      const clips = st.clips
        .filter((c) => c.trackId === t.id && (c.type === 'audio' || c.type === 'video'))
        .map((c) => {
          const m = st.media.find((mm) => mm.id === c.mediaId)
          if (!m || (c.type === 'video' && !m.hasAudio)) return null
          const volume = clipVolumeGain(c.volume) * trackVolumeGain(t) * st.masterVolume
          if (c.type === 'video' && volume <= 0) return null
          return {
            mediaPath: c.type === 'audio' ? c.audioSourcePath || m.audioPath || m.path : m.audioPath || m.path,
            start: c.start,
            duration: c.duration,
            inPoint: c.inPoint,
            speed: c.speed,
            volume,
            pan: c.pan,
            fadeIn: c.fadeIn,
            fadeOut: c.fadeOut
          }
        })
        .filter((c) => !!c && !!c.mediaPath)
      if (clips.length === 0) continue
      // faixa de vídeo mutada: o som dela não está na mixagem, então fica de fora
      if (t.kind === 'video' && t.muted) continue
      out.push({ name: t.kind === 'video' ? `${t.name} (som do vídeo)` : t.name, clips })
    }
    return out
  }

  async function exportStems(): Promise<void> {
    const st = useEditor.getState()
    const stems = st.tracks
      .filter((t) => stemSel.has(t.id))
      .map((t) => ({
        name: t.name,
        clips: st.clips
          .filter((c) => c.trackId === t.id && c.type === 'audio')
          .map((c) => {
            const m = st.media.find((mm) => mm.id === c.mediaId)
            return {
              // mesmo caminho que a exportação do vídeo usa para um clipe de áudio
              mediaPath: c.audioSourcePath || m?.audioPath || m?.path || '',
              start: c.start,
              duration: c.duration,
              inPoint: c.inPoint,
              speed: c.speed,
              // o volume do clipe vale mesmo com a faixa mutada: quem marcou a
              // faixa para exportar quer o áudio dela
              volume: clipVolumeGain(c.volume) * trackVolumeGain(t) * st.masterVolume,
              pan: c.pan,
              fadeIn: c.fadeIn,
              fadeOut: c.fadeOut
            }
          })
          .filter((c) => !!c.mediaPath)
      }))
    if (stems.length === 0) return
    setStemErr('')
    setStemFiles([])
    setStemBusy('Exportando áudio…')
    try {
      const res = await window.api.exportAudioStems({ stems, duration: st.duration() })
      if (res.ok) setStemFiles(res.files)
      else if (!res.canceled) setStemErr(res.error || 'Falha ao exportar o áudio.')
    } catch (e) {
      setStemErr((e as Error).message)
    } finally {
      setStemBusy('')
    }
  }

  const report = useMemo(
    () => analyzeTimeline(store.clips, store.media, store.duration(), store.projectW, store.projectH),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store.clips, store.media]
  )

  useEffect(() => {
    const off = window.api.onExportProgress((p) => setPercent(Math.round(p.percent)))
    return off
  }, [])

  // Post-render self-review: probe the output and sanity-check it.
  async function selfReview(outputPath: string, expectedDur: number): Promise<void> {
    const lines: string[] = []
    try {
      const meta = await window.api.probe(outputPath)
      lines.push(`Duração: ${meta.duration.toFixed(1)}s` + (expectedDur ? ` (esperado ${expectedDur.toFixed(1)}s)` : ''))
      if (expectedDur && Math.abs(meta.duration - expectedDur) / expectedDur > 0.05)
        lines.push('⚠️ Duração diverge >5% do esperado.')
      const expectAudio = store.masterVolume > 0 && store.clips.some(
        (c) =>
          (c.type === 'audio' && c.volume > 0) ||
          (c.type === 'video' && c.volume > 0 && store.media.find((m) => m.id === c.mediaId)?.hasAudio)
      )
      if (expectAudio && !meta.hasAudio) lines.push('⚠️ O projeto tinha áudio mas o MP4 saiu MUDO — verifique.')
      else if (meta.hasAudio) lines.push('✓ Faixa de áudio presente.')
      lines.push(`✓ Vídeo ${meta.width}×${meta.height}.`)
    } catch {
      lines.push('Não consegui inspecionar o arquivo exportado.')
    }
    setReview(lines)
  }

  async function chooseOutput(): Promise<void> {
    const selected = await window.api.saveFileDialog(outputPath || 'export.mp4')
    if (selected) {
      setOutputPath(selected)
      setError('')
      setDone(null)
    }
  }

  // Monta o payload do motor, campo a campo (ver CLAUDE.md). `semAudio` zera o
  // áudio de todos os clipes — usado para exportar só a imagem.
  async function montaClips(st: ReturnType<typeof useEditor.getState>, semAudio: boolean) {
    const clips = []
    const anySolo = st.tracks.some((tr) => tr.solo)
    const silenced = (trackId: string): boolean => {
      const tr = st.tracks.find((x) => x.id === trackId)
      return !!tr && (!!tr.muted || (anySolo && !tr.solo))
    }
    for (const c of st.clips) {
      const common = {
        id: c.id,
        trackOrder: st.trackOrder(c.trackId),
        start: c.start,
        duration: c.duration,
        inPoint: c.inPoint,
        volume: silenced(c.trackId) ? 0 : clipVolumeGain(c.volume) * trackVolumeGain(st.tracks.find((x) => x.id === c.trackId)) * st.masterVolume,
        pan: c.pan,
        scale: c.scale,
        scaleX: c.scaleX ?? 1,
        scaleY: c.scaleY ?? 1,
        xFrac: c.xFrac,
        yFrac: c.yFrac,
        rotate: c.rotate ?? 0,
        opacity: c.opacity,
        fit: c.fit,
        speed: c.speed,
        fadeIn: c.fadeIn,
        fadeOut: c.fadeOut,
        brightness: c.brightness,
        contrast: c.contrast,
        saturation: c.saturation,
        look: c.look,
        duck: c.duck,
        transition: c.transition,
        effects: c.effects,
        anim: c.anim,
        mask: c.mask,
        crop: c.crop
      }
      if (c.type === 'text') {
        // Rasterize the styled text to a full-canvas transparent PNG.
        const png = await rasterizeText(c, w, h)
        clips.push({
          ...common,
          mediaPath: png,
          type: 'image' as const,
          inPoint: 0,
          scale: 1,
          xFrac: 0,
          yFrac: 0,
          // o giro ja foi assado no PNG por drawTextClip, em torno do centro do
          // texto; aplicar de novo giraria a tela inteira
          rotate: 0,
          fit: 'fill' as const,
          hasAudio: false
        })
      } else {
        const m = st.media.find((mm) => mm.id === c.mediaId)!
        clips.push({
          ...common,
          mediaPath: c.type === 'audio' ? c.audioSourcePath || m.audioPath || m.path : m.path,
          audioPath: c.type === 'video' ? m.audioPath : null,
          type: c.type,
          hasAudio: semAudio ? false : c.type === 'audio' ? true : c.type === 'video' ? m.hasAudio : false
        })
      }
    }
    return clips
  }

  async function doExport(): Promise<void> {
    setError('')
    setDone(null)
    setStemErr('')
    setStemFiles([])
    setPastaFaixas('')
    const st = useEditor.getState()
    const duration = st.duration()
    if (duration <= 0) {
      setError('Adicione clipes à timeline antes de exportar.')
      return
    }
    if (!outputPath) {
      setError('Escolha onde salvar o vídeo antes de renderizar.')
      return
    }

    // Building the payload can throw (a dangling media reference, a text clip
    // that fails to rasterize). It used to run BEFORE the try, so the rejection
    // escaped with no message and the Export button just seemed dead.
    setRendering(true)
    setPercent(0)
    try {
      const clips = await montaClips(st, false)
      const res = await window.api.render({ outputPath, width: w, height: h, fps, duration, clips })
      if (res.ok) {
        setDone(res.outputPath)
        selfReview(res.outputPath, duration)
        if (separar) {
          // Pasta ao lado do MP4: a imagem sem som (cópia do render, sem
          // reencodar — não renderiza duas vezes) e um WAV por faixa com som.
          try {
            const dir = await window.api.exportStemsDir(res.outputPath)
            setPastaFaixas(dir)
            const feitos: string[] = []
            setStemBusy('Separando: vídeo sem áudio…')
            const semSom = await window.api.exportFreePath(dir, 'Vídeo (sem áudio)', 'mp4')
            await window.api.exportDropAudio(res.outputPath, semSom, false)
            feitos.push(semSom)
            setStemFiles([...feitos])
            const stems = stemsDeTudo(st)
            if (stems.length > 0) {
              setStemBusy('Separando: faixas de áudio…')
              const ra = await window.api.exportAudioStems({ stems, duration, dir })
              feitos.push(...ra.files)
              setStemFiles([...feitos])
              if (!ra.ok) throw new Error(ra.error || 'Falha ao exportar o áudio.')
            }
          } catch (e) {
            setStemErr('O vídeo foi exportado, mas a separação falhou: ' + (e as Error).message)
          } finally {
            setStemBusy('')
          }
        }
      } else {
        setError(res.error || 'Falha na exportação.')
      }
    } catch (err: any) {
      setError(err?.message || String(err))
    } finally {
      setRendering(false)
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>Exportar vídeo</h2>

        <div className="settings-section">Resolução</div>
        <div className="preset-grid">
          {PRESETS.map((p) => (
            <button
              key={p.label}
              className={`preset ${w === p.w && h === p.h ? 'active' : ''}`}
              onClick={() => {
                setW(p.w)
                setH(p.h)
              }}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="ai-row">
          <label className="field small">
            Largura
            <input type="number" value={w} onChange={(e) => setW(Number(e.target.value))} />
          </label>
          <label className="field small">
            Altura
            <input type="number" value={h} onChange={(e) => setH(Number(e.target.value))} />
          </label>
          <label className="field small">
            FPS
            <select value={fps} onChange={(e) => setFps(Number(e.target.value))}>
              <option value={24}>24</option>
              <option value={30}>30</option>
              <option value={60}>60</option>
            </select>
          </label>
        </div>

        <div className="settings-section">Destino do arquivo</div>
        <div className="export-destination">
          <input
            type="text"
            readOnly
            value={outputPath}
            placeholder="Nenhum destino selecionado"
            title={outputPath}
          />
          <button className="btn" onClick={chooseOutput} disabled={rendering}>
            📁 Escolher…
          </button>
        </div>
        <p className="hint" style={{ marginTop: 6 }}>
          Você pode escolher qualquer disco interno ou HD externo.
        </p>
        <label
          style={{
            display: 'flex',
            gap: 10,
            alignItems: 'flex-start',
            padding: '10px 12px',
            marginTop: 8,
            border: '1px solid var(--border)',
            borderRadius: 8,
            cursor: 'pointer'
          }}
        >
          <input
            type="checkbox"
            checked={separar}
            disabled={rendering}
            style={{ marginTop: 3 }}
            onChange={(e) => {
              setSeparar(e.target.checked)
              try {
                localStorage.setItem('export.separar', e.target.checked ? '1' : '0')
              } catch {
                /* sem localStorage: a opção só não é lembrada */
              }
            }}
          />
          <span>
            <b>📦 Salvar também as faixas separadas</b>
            <br />
            <span style={{ opacity: 0.75, fontSize: 12 }}>
              Além do MP4 completo, cria ao lado dele a pasta “nome do vídeo - faixas separadas” com a
              imagem sem som e um WAV para cada faixa (voz, música, som dos vídeos), todos com a mesma
              duração.
            </span>
          </span>
        </label>

        <div className="settings-section">✅ Verificação de qualidade</div>
        <div className="quality-head">
          <span className="quality-badge" style={{ background: VERDICT_LABEL[report.verdict].color }}>
            {VERDICT_LABEL[report.verdict].label}
          </span>
          <span className="quality-sub">
            movimento {Math.round(report.motionRatio * 100)}% · risco {report.score.toFixed(1)}/5
          </span>
        </div>
        {report.findings.length === 0 ? (
          <p className="hint" style={{ marginTop: 4 }}>
            Nenhum problema detectado — pode exportar.
          </p>
        ) : (
          <div className="quality-findings">
            {report.findings.map((f, i) => (
              <div key={i} className={`quality-finding sev-${f.severity}`}>
                <b>
                  {f.severity === 'critico' ? '⛔' : f.severity === 'sugestao' ? '💡' : 'ℹ️'} {f.title}
                </b>
                <span>{f.action}</span>
              </div>
            ))}
          </div>
        )}

        {rendering && (
          <div className="progress">
            <div className="progress-bar" style={{ width: `${percent}%` }} />
            <span className="progress-label">{percent}%</span>
          </div>
        )}

        {done && (
          <div className="export-done">
            ✅ Exportado com sucesso!
            <button className="btn-mini" onClick={() => window.api.showItem(done)}>
              Abrir pasta
            </button>
          </div>
        )}
        {review && (
          <div className="self-review">
            <b>🔎 Auto-revisão do arquivo:</b>
            {review.map((l, i) => (
              <div key={i}>{l}</div>
            ))}
          </div>
        )}
        {error && <div className="ai-error">{error}</div>}

        <div className="settings-section">Só o áudio — faixas separadas (WAV)</div>
        <p className="hint" style={{ marginTop: 0 }}>
          Um arquivo por faixa marcada, com a duração inteira do projeto e cada clipe na posição em que
          está. Para trabalhar a música ou a narração fora e trazer de volta encaixando em 00:00.
        </p>
        {faixasAudio.length === 0 && <p className="hint">Este projeto não tem faixa de áudio.</p>}
        {faixasAudio.map(({ t, n }) => (
          <label key={t.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '2px 0' }}>
            <input
              type="checkbox"
              checked={stemSel.has(t.id)}
              disabled={n === 0 || !!stemBusy}
              onChange={() =>
                setStemSel((s) => {
                  const novo = new Set(s)
                  if (novo.has(t.id)) novo.delete(t.id)
                  else novo.add(t.id)
                  return novo
                })
              }
            />
            <span>
              {t.name} <span style={{ opacity: 0.6 }}>— {n} clipe(s)</span>
            </span>
          </label>
        ))}
        <div style={{ marginTop: 6 }}>
          <button className="btn" onClick={exportStems} disabled={stemSel.size === 0 || !!stemBusy || rendering}>
            {stemBusy || `🎵 Exportar ${stemSel.size || ''} faixa(s) de áudio…`}
          </button>
        </div>
        {stemErr && <div className="ai-error">{stemErr}</div>}
        {stemFiles.length > 0 && (
          <div className="self-review">
            <b>✅ Arquivos exportados:</b>
            {pastaFaixas && (
              <div>
                Pasta: {pastaFaixas}{' '}
                <button className="btn-mini" onClick={() => window.api.showItem(stemFiles[0] || pastaFaixas)}>
                  Abrir pasta
                </button>
              </div>
            )}
            {stemFiles.map((f) => (
              <div key={f}>
                {f}{' '}
                <button className="btn-mini" onClick={() => window.api.showItem(f)}>
                  Mostrar na pasta
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="modal-actions">
          <button className="btn" onClick={onClose} disabled={rendering}>
            Fechar
          </button>
          {rendering && (
            <button className="btn" onClick={() => window.api.cancelRender()}>
              ✕ Cancelar
            </button>
          )}
          <button className="btn btn-primary" onClick={doExport} disabled={rendering || !!stemBusy || !outputPath}>
            {stemBusy && !rendering
              ? stemBusy
              : rendering
                ? `Renderizando… ${percent}%`
                : outputPath
                  ? separar
                    ? '⬆ Renderizar MP4 + faixas separadas'
                    : '⬆ Renderizar MP4'
                  : 'Escolha o destino'}
          </button>
        </div>
      </div>
    </div>
  )
}
