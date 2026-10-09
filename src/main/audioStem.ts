import { spawn } from 'child_process'
import { existsSync } from 'fs'
import { join } from 'path'
import { ffmpegBin, atempoChain, panFilter } from './ffmpeg'

// Exporta UMA faixa de áudio da timeline como WAV, do zero até o fim do
// projeto, com cada clipe na posição em que está. Serve para tirar a música (ou
// a narração) como arquivo à parte, trabalhar fora e trazer de volta encaixando
// no mesmo lugar.
//
// O que é aplicado: posição, corte, velocidade, fades, volume e pan de cada
// clipe — o mesmo encadeamento do motor de render. O que NÃO é aplicado, de
// propósito: o ducking. Ele depende das OUTRAS faixas; assado aqui, a música
// voltaria já abaixada e seria abaixada de novo na mixagem.
export interface StemClip {
  mediaPath: string
  start: number
  duration: number
  inPoint: number
  speed: number
  volume: number
  pan?: number
  fadeIn: number
  fadeOut: number
}

const MICRO_FADE = 0.03

export function stemArgs(clips: StemClip[], duration: number, outPath: string): string[] {
  const D = Math.max(0.1, duration)
  const args: string[] = ['-y', '-v', 'error', '-progress', 'pipe:1', '-nostats']
  const filters: string[] = []
  const labels: string[] = []
  clips.forEach((c, i) => {
    const speed = Math.max(0.05, c.speed || 1)
    const consumido = c.duration * speed
    args.push('-ss', Math.max(0, c.inPoint).toFixed(3), '-t', Math.max(0.001, consumido).toFixed(3), '-i', c.mediaPath)
    const maxFade = Math.max(0.001, c.duration / 2)
    const fIn = Math.min(c.fadeIn > 0 ? c.fadeIn : MICRO_FADE, maxFade)
    const fOut = Math.min(c.fadeOut > 0 ? c.fadeOut : MICRO_FADE, maxFade)
    const delayMs = Math.round(Math.max(0, c.start) * 1000)
    const partes = [
      // tudo em 48 kHz estéreo antes de misturar: o amix exige entradas iguais
      'aresample=48000',
      'aformat=sample_fmts=fltp:channel_layouts=stereo',
      'asetpts=PTS-STARTPTS',
      ...atempoChain(speed),
      `afade=t=in:st=0:d=${fIn.toFixed(3)}`,
      `afade=t=out:st=${Math.max(0, c.duration - fOut).toFixed(3)}:d=${fOut.toFixed(3)}`,
      `adelay=${delayMs}|${delayMs}`,
      `volume=${Math.max(0, c.volume).toFixed(4)}`
    ]
    filters.push(`[${i}:a:0]${partes.join(',')}${panFilter(c.pan)}[s${i}]`)
    labels.push(`[s${i}]`)
  })
  // completa com silêncio até o fim do projeto e corta ali: o arquivo tem
  // exatamente a duração da timeline, então entra de volta em 00:00 e encaixa
  //
  // `aresample=async=1:first_pts=0` é obrigatório: o adelay não escreve o
  // silêncio inicial como amostras, só desloca os timestamps. Sem isto a saída
  // começava no PRIMEIRO CLIPE em vez de em 00:00 — medido: uma faixa cujo
  // primeiro clipe está em 337 s saiu com 742 s em vez de 1079 s, tudo adiantado
  // em 337 s. (O motor de render usa o mesmo par aresample+asetpts.)
  const cauda = `aresample=async=1:first_pts=0,apad=whole_dur=${D.toFixed(3)},atrim=0:${D.toFixed(3)},asetpts=N/SR/TB[out]`
  if (labels.length === 0) {
    filters.push(`anullsrc=channel_layout=stereo:sample_rate=48000,atrim=0:${D.toFixed(3)}[out]`)
  } else if (labels.length === 1) {
    filters.push(`${labels[0]}${cauda}`)
  } else {
    filters.push(`${labels.join('')}amix=inputs=${labels.length}:normalize=0:dropout_transition=0:duration=longest,${cauda}`)
  }
  args.push('-filter_complex', filters.join(';'), '-map', '[out]', '-c:a', 'pcm_s24le', '-ar', '48000', outPath)
  return args
}

export function renderAudioStem(
  clips: StemClip[],
  duration: number,
  outPath: string,
  onProgress?: (pct: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegBin(), stemArgs(clips, duration, outPath), { windowsHide: true })
    let err = ''
    let buf = ''
    p.stdout.on('data', (d) => {
      buf += String(d)
      const linhas = buf.split('\n')
      buf = linhas.pop() ?? ''
      for (const l of linhas) {
        const m = /^out_time_us=(\d+)/.exec(l.trim())
        if (m && onProgress) onProgress(Math.min(1, Number(m[1]) / 1e6 / Math.max(0.1, duration)))
      }
    })
    p.stderr.on('data', (d) => (err += String(d)))
    p.on('error', reject)
    p.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`ffmpeg saiu com ${code}: ${err.slice(-400)}`))
    )
  })
}

// Copia o vídeo sem a trilha de áudio (sem reencodar — o vídeo sai idêntico).
export function dropAudio(inPath: string, outPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(
      ffmpegBin(),
      ['-y', '-v', 'error', '-i', inPath, '-map', '0:v:0', '-c:v', 'copy', '-an', '-movflags', '+faststart', outPath],
      { windowsHide: true }
    )
    let err = ''
    p.stderr.on('data', (d) => (err += String(d)))
    p.on('error', reject)
    p.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`ffmpeg saiu com ${code}: ${err.slice(-300)}`))
    )
  })
}

// Caminho livre dentro de uma pasta (não sobrescreve o que já existe).
export function freePath(dir: string, nome: string, ext: string): string {
  const base = (nome || 'arquivo').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || 'arquivo'
  let out = join(dir, `${base}.${ext}`)
  for (let n = 2; existsSync(out); n++) out = join(dir, `${base} (${n}).${ext}`)
  return out
}

// Nome de arquivo seguro e que não sobrescreve um stem já exportado.
export function stemPath(dir: string, nome: string): string {
  const base = (nome || 'faixa').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || 'faixa'
  let out = join(dir, `${base}.wav`)
  for (let n = 2; existsSync(out); n++) out = join(dir, `${base} (${n}).wav`)
  return out
}
