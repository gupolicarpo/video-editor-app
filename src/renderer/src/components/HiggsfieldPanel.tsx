import { useEffect, useState } from 'react'
import { nanoid } from 'nanoid'
import { useEditor } from '../store'
import { HF_MODELS, hfModel } from '../../../shared/higgsfield'

// Geração de vídeo pela API da Higgsfield (uma chave, vários modelos). O custo
// REAL vem da própria Higgsfield (endpoint de estimativa) antes de gastar, e
// passa pelo orçamento do Produtor IA como qualquer outra geração.
export function HiggsfieldPanel({ onOpenSettings }: { onOpenSettings: () => void }): JSX.Element {
  const addMedia = useEditor((s) => s.addMedia)
  // clipe selecionado na timeline: imagem entra direto; vídeo vira o quadro atual
  const selected = useEditor((s) => s.clips.find((c) => c.id === s.selectedClipId) ?? null)
  const selMedia = useEditor((s) => (selected ? s.media.find((m) => m.id === selected.mediaId) ?? null : null))
  const playhead = useEditor((s) => s.playhead)
  const [capturando, setCapturando] = useState(false)
  const [modelId, setModelId] = useState(HF_MODELS[0].id)
  const [prompt, setPrompt] = useState('')
  const [negative, setNegative] = useState('')
  const [duration, setDuration] = useState(5)
  const [resolution, setResolution] = useState('720p')
  const [aspect, setAspect] = useState('16:9')
  const [audio, setAudio] = useState(true)
  const [images, setImages] = useState<string[]>([])
  const [hasKeys, setHasKeys] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [err, setErr] = useState('')
  const m = hfModel(modelId) || HF_MODELS[0]

  useEffect(() => {
    window.api.getSettings().then((s: any) => setHasKeys(!!s.higgsfieldKeyId && !!s.higgsfieldKeySecret))
    const off = window.api.onAiProgress((p) => setStatus(p.message))
    return off
  }, [])

  // ao trocar de modelo, acerta duração/resolução para valores que ele aceita
  useEffect(() => {
    if (m.durations && !m.durations.includes(duration)) setDuration(m.durations[0])
    if (m.durationRange && (duration < m.durationRange.min || duration > m.durationRange.max)) setDuration(m.durationRange.default)
    if (m.resolutions && !m.resolutions.includes(resolution)) setResolution(m.resolutions.includes('720p') ? '720p' : m.resolutions[0])
    if (m.aspects && !m.aspects.includes(aspect)) setAspect(m.aspects[0])
    if (images.length > m.maxImages) setImages(images.slice(0, m.maxImages))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelId])

  async function pick(): Promise<void> {
    const paths = await window.api.openFiles()
    const imgs = paths.filter((p) => /\.(png|jpe?g|webp|gif)$/i.test(p))
    if (imgs.length) setImages((prev) => [...prev, ...imgs].slice(0, m.maxImages))
  }
  const fileName = (p: string): string => p.split(/[\\/]/).pop() || ''

  // Usa o que está selecionado na timeline. Imagem: o próprio arquivo. Vídeo: o
  // quadro na posição da agulha (ou o 1º quadro, se a agulha está fora do clipe),
  // capturado pelo <video> do preview e salvo como PNG temporário.
  async function usarClipeSelecionado(): Promise<void> {
    const p = await caminhoDoClipe()
    if (p) setImages((prev) => (prev.includes(p) ? prev : [...prev, p]).slice(0, m.maxImages))
  }

  // Devolve o caminho da imagem a usar a partir do clipe selecionado (ou null,
  // com a mensagem de erro já exibida).
  async function caminhoDoClipe(): Promise<string | null> {
    if (!selected || !selMedia) {
      setErr('Clique primeiro num clipe de imagem ou vídeo na timeline.')
      return null
    }
    setErr('')
    if (selMedia.type === 'image') return selMedia.path
    if (selMedia.type !== 'video') {
      setErr('O clipe selecionado não é imagem nem vídeo.')
      return null
    }
    setCapturando(true)
    try {
      const dentro = playhead >= selected.start && playhead < selected.start + selected.duration
      const t = dentro ? selected.inPoint + (playhead - selected.start) * (selected.speed || 1) : selected.inPoint + 0.1
      const png = await new Promise<string>((resolve, reject) => {
        const v = document.createElement('video')
        v.muted = true
        v.preload = 'auto'
        const fim = (): void => {
          v.removeAttribute('src')
          v.load()
        }
        v.onloadeddata = () => {
          v.currentTime = Math.max(0, t)
        }
        v.onseeked = () => {
          try {
            const cv = document.createElement('canvas')
            cv.width = v.videoWidth
            cv.height = v.videoHeight
            cv.getContext('2d')!.drawImage(v, 0, 0)
            const b64 = cv.toDataURL('image/png').split(',')[1]
            fim()
            resolve(b64)
          } catch (e) {
            fim()
            reject(e)
          }
        }
        v.onerror = () => {
          fim()
          reject(new Error('Não consegui ler o vídeo para capturar o quadro.'))
        }
        v.src = window.api.mediaUrl(selMedia.path)
      })
      const path = await window.api.writeTempPng(png)
      setStatus(`Quadro capturado em ${t.toFixed(2)} s de ${fileName(selMedia.path)}.`)
      return path
    } catch (e: any) {
      setErr(e?.message || String(e))
      return null
    } finally {
      setCapturando(false)
    }
  }

  async function run(): Promise<void> {
    setErr('')
    if (!hasKeys) {
      setErr('Configure o ID e o Secret da chave Higgsfield em ⚙ Configurações.')
      onOpenSettings()
      return
    }
    if (m.maxImages === 0 && !prompt.trim()) return setErr('Escreva um prompt.')
    let imagens = images
    if (m.maxImages > 0 && imagens.length === 0) {
      // sem imagem escolhida: usa o clipe selecionado na timeline, sem passo extra
      const p = selected ? await caminhoDoClipe() : null
      if (!p) {
        if (!selected) setErr('Escolha uma imagem (📍 clipe selecionado na timeline ou 🖼 arquivo).')
        return
      }
      imagens = [p]
      setImages(imagens)
    }

    setBusy(true)
    setStatus('Preparando…')
    const req = {
      modelId,
      prompt,
      negativePrompt: negative,
      duration,
      resolution: m.resolutions ? resolution : undefined,
      aspectRatio: m.aspects ? aspect : undefined,
      generateAudio: m.audio ? audio : undefined,
      imagePaths: imagens
    }
    let reserve: any = null
    try {
      // 1) upload + custo real
      const prep = await window.api.higgsfieldPrepare(req)
      if (!prep.ok || !prep.body || !prep.path) throw new Error(prep.error || 'Falha ao preparar o pedido.')
      const estimatedUsd = prep.usd ?? +(0.1 * duration).toFixed(2)
      const custo =
        prep.usd !== undefined
          ? `US$ ${prep.usd.toFixed(3)}${prep.credits !== undefined ? ` (${prep.credits} créditos)` : ''}`
          : `~US$ ${estimatedUsd} (estimativa própria; a Higgsfield não respondeu o custo)`
      // 2) orçamento do app
      reserve = await window.api.budgetReserve({ tool: `higgsfield:${modelId}`, operation: 'higgsfield_gen', estimatedUsd })
      if (reserve.needApproval) {
        if (!confirm(`${reserve.reason}\n\nCusto deste vídeo: ${custo}\n\nProsseguir?`)) {
          setBusy(false)
          setStatus('')
          return
        }
        reserve = await window.api.budgetReserve({ tool: `higgsfield:${modelId}`, operation: 'higgsfield_gen', estimatedUsd, approved: true })
      }
      if (!reserve.ok) throw new Error(reserve.reason || 'Bloqueado pelo orçamento.')
      setStatus(`Custo: ${custo}. Enviando…`)
      // 3) gera, acompanha, baixa
      const res = await window.api.higgsfieldGenerate({ path: prep.path, body: prep.body, modelId })
      await window.api.budgetReconcile({ entryId: reserve.entryId, actualUsd: res.ok ? estimatedUsd : 0, success: !!res.ok })
      if (!res.ok || !res.mediaPath) throw new Error(res.error || 'Falha na geração.')
      const meta = await window.api.probe(res.mediaPath)
      addMedia({
        id: nanoid(8),
        name: res.mediaPath.split(/[\\/]/).pop() || 'higgsfield.mp4',
        path: res.mediaPath,
        type: meta.type,
        duration: meta.duration,
        width: meta.width,
        height: meta.height,
        hasAudio: meta.hasAudio,
        hasVideo: meta.hasVideo,
        fps: meta.fps
      })
      setStatus(`✅ Vídeo da Higgsfield adicionado à Mídia (${custo}).`)
    } catch (e: any) {
      if (reserve?.entryId) await window.api.budgetReconcile({ entryId: reserve.entryId, actualUsd: 0, success: false })
      setErr(e?.message || String(e))
      setStatus('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="kling-panel">
      <div className="insp-section">🎥 Gerar com Higgsfield (API)</div>
      <p className="hint" style={{ marginTop: -4 }}>
        Uma chave, vários modelos. O custo exato aparece antes de gerar. {!hasKeys && '⚠️ Faltam as chaves.'}
      </p>

      <label className="field small">
        Modelo
        <select value={modelId} onChange={(e) => setModelId(e.target.value)}>
          {HF_MODELS.map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
        </select>
      </label>
      <p className="hint" style={{ marginTop: -2 }}>{m.notes}</p>

      <div className="ai-row">
        <label className="field small">
          Duração
          {m.durations ? (
            <select value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
              {m.durations.map((d) => (
                <option key={d} value={d}>
                  {d}s
                </option>
              ))}
            </select>
          ) : (
            <input
              type="number"
              min={m.durationRange?.min}
              max={m.durationRange?.max}
              value={duration}
              onChange={(e) => setDuration(Number(e.target.value))}
            />
          )}
        </label>
        {m.resolutions && (
          <label className="field small">
            Resolução
            <select value={resolution} onChange={(e) => setResolution(e.target.value)}>
              {m.resolutions.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </label>
        )}
        {m.aspects && (
          <label className="field small">
            Proporção
            <select value={aspect} onChange={(e) => setAspect(e.target.value)}>
              {m.aspects.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {m.audio && (
        <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input type="checkbox" checked={audio} onChange={(e) => setAudio(e.target.checked)} /> Gerar áudio junto
        </label>
      )}

      {m.maxImages > 0 && (
        <p className="hint" style={{ marginTop: -2 }}>
          {selected && selMedia
            ? `Selecionado na timeline: ${fileName(selMedia.path)} (${selMedia.type === 'image' ? 'imagem' : selMedia.type === 'video' ? 'vídeo — usa o quadro na agulha' : selMedia.type})`
            : 'Nenhum clipe selecionado na timeline. Clique num clipe de imagem ou vídeo, ou escolha um arquivo.'}
        </p>
      )}
      {m.maxImages > 0 && (
        <div className="ls-pick">
          <button
            className="btn btn-primary"
            onClick={usarClipeSelecionado}
            disabled={capturando || !selected || images.length >= m.maxImages}
            title={
              selected
                ? selMedia?.type === 'video'
                  ? 'Captura o quadro do vídeo selecionado na posição da agulha'
                  : 'Usa a imagem selecionada na timeline'
                : 'Clique num clipe da timeline primeiro'
            }
          >
            {capturando ? 'Capturando…' : '📍 Usar o clipe selecionado'}
          </button>
          <button className="btn btn-sec" onClick={pick} disabled={images.length >= m.maxImages}>
            🖼 {m.maxImages === 1 ? 'Imagem inicial' : `Imagens de referência (${images.length}/${m.maxImages})`}
          </button>
          <span className="ls-file" title={images.join('\n')}>
            {images.length ? images.map(fileName).join(', ') : 'nenhuma'}
          </span>
          {images.length > 0 && (
            <button className="btn-mini ghost" onClick={() => setImages([])} title="Limpar imagens">
              ✕
            </button>
          )}
        </div>
      )}

      <label className="field">
        <textarea
          rows={2}
          value={prompt}
          placeholder={m.maxImages === 0 ? 'Descreva o vídeo…' : 'Descreva o movimento / a cena (opcional)…'}
          onChange={(e) => setPrompt(e.target.value)}
        />
      </label>
      {m.negativePrompt && (
        <label className="field">
          <input
            type="text"
            value={negative}
            placeholder="Prompt negativo (o que evitar) — opcional"
            onChange={(e) => setNegative(e.target.value)}
          />
        </label>
      )}

      <div className="ai-row">
        <button className="btn btn-primary full" onClick={run} disabled={busy}>
          {busy ? 'Processando…' : '🎥 Gerar com Higgsfield'}
        </button>
        {busy && (
          <button className="btn" onClick={() => window.api.higgsfieldCancel()} title="Cancela se ainda estiver na fila (não é cobrado)">
            ✕
          </button>
        )}
      </div>
      {status && <div className="ai-status">{status}</div>}
      {err && <div className="ai-error">{err}</div>}
    </div>
  )
}
