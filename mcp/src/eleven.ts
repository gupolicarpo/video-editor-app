import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { loadSettings } from './project'

export interface TtsOptions {
  text: string
  voiceId: string
  modelId?: string
  stability?: number
  similarity?: number
  style?: number
  speed?: number
  outDir: string
}

/**
 * ElevenLabs text-to-speech with the key saved in the app (⚙ Configurações).
 * The app stores elevenApiKey in plain text so this plain Node process can use
 * it; an old `enc:` value (Electron safeStorage) can't be read here — the user
 * just saves the settings once in the app to rewrite it plain.
 */
export async function elevenTts(o: TtsOptions): Promise<string> {
  const key = loadSettings().elevenApiKey
  if (!key) throw new Error('Sem chave do ElevenLabs. Configure em ⚙ Configurações no app.')
  if (key.startsWith('enc:'))
    throw new Error('A chave do ElevenLabs ainda está criptografada: abra ⚙ Configurações no app e clique em Salvar uma vez.')
  const body = JSON.stringify({
    text: o.text,
    model_id: o.modelId || 'eleven_multilingual_v2',
    voice_settings: {
      stability: o.stability ?? 0.63,
      similarity_boost: o.similarity ?? 0.75,
      style: o.style ?? 0.1,
      use_speaker_boost: true,
      speed: o.speed ?? 1
    }
  })
  const call = (fmt: string): Promise<Response> =>
    fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(o.voiceId)}?output_format=${fmt}`, {
      method: 'POST',
      headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      body
    })
  // 192 kbps needs the Creator plan; fall back to 128 when refused.
  let res = await call('mp3_44100_192')
  if (res.status === 403) {
    const txt = await res.text()
    if (!/format|subscription|tier|plan/i.test(txt)) throw new Error(`ElevenLabs 403: ${txt.slice(0, 300)}`)
    res = await call('mp3_44100_128')
  }
  if (!res.ok) throw new Error(`ElevenLabs ${res.status}: ${(await res.text()).slice(0, 300)}`)
  mkdirSync(o.outDir, { recursive: true })
  const out = join(o.outDir, `narracao-${Date.now()}.mp3`)
  writeFileSync(out, Buffer.from(await res.arrayBuffer()))
  return out
}
