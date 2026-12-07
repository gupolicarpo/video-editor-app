import { contextBridge, ipcRenderer } from 'electron'

const api = {
  openFiles: (): Promise<string[]> => ipcRenderer.invoke('dialog:openFiles'),
  probe: (path: string) => ipcRenderer.invoke('media:probe', path),
  mediaPeaks: (path: string, buckets?: number): Promise<number[]> =>
    ipcRenderer.invoke('media:peaks', path, buckets),
  checkMissingMedia: (paths: string[]): Promise<string[]> =>
    ipcRenderer.invoke('media:checkMissing', paths),
  relocateMedia: (missingNames: string[]): Promise<Record<string, string>> =>
    ipcRenderer.invoke('dialog:relocateMedia', missingNames),
  onImportProgress: (cb: (p: { path: string; pct: number; stage: string }) => void) => {
    const listener = (_e: unknown, p: any) => cb(p)
    ipcRenderer.on('import:progress', listener)
    return () => {
      ipcRenderer.removeListener('import:progress', listener)
    }
  },
  proxyEnsure: (mediaId: string, src: string) => ipcRenderer.invoke('proxy:ensure', mediaId, src),
  proxyPlaying: (v: boolean): void => ipcRenderer.send('proxy:playing', v),
  onProxyProgress: (cb: (p: { mediaId: string; pct: number }) => void) => {
    const listener = (_e: unknown, p: any) => cb(p)
    ipcRenderer.on('proxy:progress', listener)
    return () => {
      ipcRenderer.removeListener('proxy:progress', listener)
    }
  },
  onProxyDone: (cb: (p: { mediaId: string; src: string; path: string | null }) => void) => {
    const listener = (_e: unknown, p: any) => cb(p)
    ipcRenderer.on('proxy:done', listener)
    return () => {
      ipcRenderer.removeListener('proxy:done', listener)
    }
  },
  saveFileDialog: (defaultName: string): Promise<string | null> =>
    ipcRenderer.invoke('dialog:saveFile', defaultName),
  render: (payload: unknown) => ipcRenderer.invoke('export:render', payload),
  cancelRender: (): Promise<boolean> => ipcRenderer.invoke('export:cancel'),
  exportAudioStems: (payload: {
    stems: Array<{ name: string; clips: unknown[] }>
    duration: number
    dir?: string
  }): Promise<{ ok: boolean; files: string[]; canceled?: boolean; error?: string }> =>
    ipcRenderer.invoke('export:audioStems', payload),
  pickFolder: (title: string): Promise<string | null> => ipcRenderer.invoke('dialog:pickFolder', title),
  exportFreePath: (dir: string, nome: string, ext: string): Promise<string> =>
    ipcRenderer.invoke('export:freePath', dir, nome, ext),
  exportDropAudio: (inPath: string, outPath: string, apagarEntrada = true): Promise<string> =>
    ipcRenderer.invoke('export:dropAudio', inPath, outPath, apagarEntrada),
  exportStemsDir: (mp4Path: string): Promise<string> => ipcRenderer.invoke('export:stemsDir', mp4Path),
  onStemProgress: (cb: (p: { index: number; total: number; pct: number }) => void): (() => void) => {
    const listener = (_e: unknown, p: { index: number; total: number; pct: number }): void => cb(p)
    ipcRenderer.on('export:stemProgress', listener)
    return () => {
      ipcRenderer.removeListener('export:stemProgress', listener)
    }
  },
  onExportProgress: (cb: (p: { percent: number; time: number }) => void) => {
    const listener = (_e: unknown, p: any) => cb(p)
    ipcRenderer.on('export:progress', listener)
    return () => {
      ipcRenderer.removeListener('export:progress', listener)
    }
  },
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch: unknown) => ipcRenderer.invoke('settings:set', patch),
  settingsPath: (): Promise<string> => ipcRenderer.invoke('settings:path'),
  generate: (payload: unknown) => ipcRenderer.invoke('ai:generate', payload),
  cancelAi: (): Promise<boolean> => ipcRenderer.invoke('ai:cancel'),
  enhancePrompt: (payload: { prompt: string; mode: string }) => ipcRenderer.invoke('ai:enhancePrompt', payload),
  lumaModify: (payload: unknown) => ipcRenderer.invoke('luma:modify', payload),
  heygenGenerate: (payload: unknown) => ipcRenderer.invoke('heygen:generate', payload),
  gapFill: (payload: unknown) => ipcRenderer.invoke('ai:gapFill', payload),
  klingGenerate: (payload: unknown) => ipcRenderer.invoke('kling:generate', payload),
  klingOmniEdit: (payload: unknown): Promise<{ ok: boolean; path?: string; error?: string }> =>
    ipcRenderer.invoke('kling:omniEdit', payload),
  klingListElements: (): Promise<{ ok: boolean; elements: { name: string; id: string }[]; error?: string }> =>
    ipcRenderer.invoke('kling:listElements'),
  klingCreateElement: (p: {
    name: string
    frontalPath: string
    extraPaths: string[]
  }): Promise<{ ok: boolean; element?: { name: string; id: string }; error?: string }> =>
    ipcRenderer.invoke('kling:createElement', p),
  higgsfieldPrepare: (
    req: unknown
  ): Promise<{ ok: boolean; error?: string; body?: Record<string, unknown>; path?: string; usd?: number; credits?: number }> =>
    ipcRenderer.invoke('higgsfield:prepare', req),
  higgsfieldGenerate: (p: {
    path: string
    body: Record<string, unknown>
    modelId: string
  }): Promise<{ ok: boolean; mediaPath?: string; error?: string; requestId?: string }> =>
    ipcRenderer.invoke('higgsfield:generate', p),
  higgsfieldCancel: (): Promise<boolean> => ipcRenderer.invoke('higgsfield:cancel'),
  higgsfieldTest: (patch?: { higgsfieldKeyId?: string; higgsfieldKeySecret?: string }): Promise<{ ok: boolean; message: string }> =>
    ipcRenderer.invoke('higgsfield:test', patch),
  remakeAnalyze: (sourcePath: string) => ipcRenderer.invoke('remake:analyze', sourcePath),
  remakeRefine: (payload: unknown) => ipcRenderer.invoke('remake:refine', payload),
  budgetState: () => ipcRenderer.invoke('budget:state'),
  budgetReserve: (payload: unknown) => ipcRenderer.invoke('budget:reserve', payload),
  budgetReconcile: (payload: unknown) => ipcRenderer.invoke('budget:reconcile', payload),
  enhanceClip: (payload: unknown) => ipcRenderer.invoke('enhance:clip', payload),
  enhanceAudio: (payload: unknown) => ipcRenderer.invoke('audio:enhance', payload),
  autoGrade: (payload: unknown) => ipcRenderer.invoke('clip:autoGrade', payload),
  saveRecording: (payload: {
    bytes: ArrayBuffer
    baseName: string
    fps: number
    hasAudio: boolean
  }): Promise<{
    path: string
    duration: number
    width: number
    height: number
    hasAudio: boolean
    fps: number
  }> => ipcRenderer.invoke('record:save', payload),
  openBroadcast: (): Promise<boolean> => ipcRenderer.invoke('shell:openBroadcast'),
  recordStreamOpen: (baseName: string): Promise<string> =>
    ipcRenderer.invoke('record:streamOpen', baseName),
  recordStreamChunk: (id: string, bytes: ArrayBuffer): Promise<boolean> =>
    ipcRenderer.invoke('record:streamChunk', id, bytes),
  recordStreamClose: (payload: { id: string; fps: number; hasAudio: boolean; audioOnly?: boolean }): Promise<{
    ok: boolean
    rec?: {
      path: string; duration: number; width: number; height: number
      hasAudio: boolean; hasVideo: boolean; fps: number
    }
    error?: string
    raw?: string | null
  }> => ipcRenderer.invoke('record:streamClose', payload),
  screenSources: (): Promise<Array<{ id: string; name: string }>> =>
    ipcRenderer.invoke('record:screenSources'),
  // avisa qual fonte o getDisplayMedia deve devolver (o handler do main não
  // recebe essa escolha por conta própria)
  setDisplaySource: (id: string | null): Promise<boolean> =>
    ipcRenderer.invoke('record:setDisplaySource', id),
  perfLog: (line: string): Promise<void> => ipcRenderer.invoke('perf:log', line),
  perfProfile: (segundos: number): Promise<string> => ipcRenderer.invoke('perf:profile', segundos),
  perfTrace: (segundos: number): Promise<string> => ipcRenderer.invoke('perf:trace', segundos),
  generateElement: (payload: { prompt: string; size?: string }): Promise<{ ok: boolean; path?: string; error?: string }> =>
    ipcRenderer.invoke('elements:generate', payload),
  libraryList: (): Promise<
    Array<{
      id: string
      name: string
      path: string
      type: 'image'
      width: number
      height: number
      prompt?: string
      source: 'ai' | 'upload'
      createdAt: number
    }>
  > => ipcRenderer.invoke('library:list'),
  libraryAdd: (item: {
    name: string
    path: string
    type: 'image'
    width: number
    height: number
    prompt?: string
    source: 'ai' | 'upload'
  }) => ipcRenderer.invoke('library:add', item),
  libraryRemove: (id: string, deleteFile: boolean): Promise<boolean> =>
    ipcRenderer.invoke('library:remove', { id, deleteFile }),
  libraryScanOrphans: (): Promise<{ imported: number }> => ipcRenderer.invoke('library:scanOrphans'),
  fxCatalog: (): Promise<Array<{ id: string; label: string; group: string; seconds: number; hint: string }>> =>
    ipcRenderer.invoke('fx:catalog'),
  fxRender: (payload: {
    id: string
    width: number
    height: number
    fps: number
    seconds?: number
  }): Promise<{ ok: boolean; path?: string; cached?: boolean; error?: string }> =>
    ipcRenderer.invoke('fx:render', payload),
  onFxProgress: (cb: (pct: number) => void) => {
    const listener = (_e: unknown, p: number) => cb(p)
    ipcRenderer.on('fx:progress', listener)
    return () => {
      ipcRenderer.removeListener('fx:progress', listener)
    }
  },
  elevenBalance: (): Promise<{ ok: boolean; remaining?: number; limit?: number; error?: string }> =>
    ipcRenderer.invoke('eleven:balance'),
  elevenIsolate: (payload: {
    path: string
    inPoint: number
    duration: number
    isVideo: boolean
  }): Promise<{ ok: boolean; mediaPath?: string; error?: string }> =>
    ipcRenderer.invoke('eleven:isolate', payload),
  elevenVoices: (): Promise<{
    ok: boolean
    voices?: Array<{ id: string; name: string; category: string }>
    error?: string
  }> => ipcRenderer.invoke('eleven:voices'),
  elevenTts: (payload: {
    text: string
    voiceId: string
    modelId: string
    stability: number
    similarity: number
    style: number
    speed: number
  }): Promise<{ ok: boolean; mediaPath?: string; error?: string }> =>
    ipcRenderer.invoke('eleven:tts', payload),
  matteAvailable: (): Promise<boolean> => ipcRenderer.invoke('matte:available'),
  matteClip: (path: string): Promise<{ path: string; frames: number; provider: string }> =>
    ipcRenderer.invoke('matte:clip', path),
  onMatteProgress: (cb: (p: number) => void) => {
    const listener = (_e: unknown, p: number) => cb(p)
    ipcRenderer.on('matte:progress', listener)
    return () => {
      ipcRenderer.removeListener('matte:progress', listener)
    }
  },
  transcriptionAvailable: () => ipcRenderer.invoke('transcribe:available'),
  transcribeMedia: (payload: unknown) => ipcRenderer.invoke('transcribe:media', payload),
  saveSrt: (payload: unknown) => ipcRenderer.invoke('transcribe:saveSrt', payload),
  onEnhanceProgress: (cb: (p: number) => void) => {
    const listener = (_e: unknown, p: number) => cb(p)
    ipcRenderer.on('enhance:progress', listener)
    return () => {
      ipcRenderer.removeListener('enhance:progress', listener)
    }
  },
  applyLook: (payload: unknown) => ipcRenderer.invoke('look:apply', payload),
  onLookProgress: (cb: (p: number) => void) => {
    const listener = (_e: unknown, p: number) => cb(p)
    ipcRenderer.on('look:progress', listener)
    return () => {
      ipcRenderer.removeListener('look:progress', listener)
    }
  },
  onAiProgress: (cb: (s: { stage: string; message: string }) => void) => {
    const listener = (_e: unknown, s: any) => cb(s)
    ipcRenderer.on('ai:progress', listener)
    return () => {
      ipcRenderer.removeListener('ai:progress', listener)
    }
  },
  ffmpegInfo: () => ipcRenderer.invoke('app:ffmpegInfo'),
  showItem: (p: string) => ipcRenderer.invoke('shell:showItem', p),
  saveProject: (data: unknown) => ipcRenderer.invoke('project:save', data),
  openProject: () => ipcRenderer.invoke('project:open'),
  autosaveWrite: (data: unknown, force = false, generation?: number): Promise<{ ok: boolean; error?: string; conflict?: boolean }> =>
    ipcRenderer.invoke('project:autosaveWrite', data, force, generation),
  autosaveRead: () => ipcRenderer.invoke('project:autosaveRead'),
  // Depois que o reload externo foi aplicado: só então um autosave pode gravar.
  autosaveApplied: (): Promise<boolean> => ipcRenderer.invoke('project:autosaveApplied'),
  autosaveGeneration: (): Promise<number> => ipcRenderer.invoke('project:autosaveGeneration'),
  sessionSave: (name: string, data: unknown) => ipcRenderer.invoke('session:save', { name, data }),
  sessionList: (): Promise<Array<{ name: string; file: string; mtime: number }>> =>
    ipcRenderer.invoke('session:list'),
  sessionLoad: (file: string) => ipcRenderer.invoke('session:load', file),
  sessionDelete: (file: string): Promise<boolean> => ipcRenderer.invoke('session:delete', file),
  snapshotList: (): Promise<Array<{ file: string; name: string; mtime: number; clips: number }>> =>
    ipcRenderer.invoke('snapshot:list'),
  snapshotLoad: (file: string) => ipcRenderer.invoke('snapshot:load', file),
  onProjectExternalChange: (cb: (payload: { data: unknown; gen: number }) => void) => {
    const listener = (_e: unknown, payload: { data: unknown; gen: number }) => cb(payload)
    ipcRenderer.on('project:externalChange', listener)
    return () => {
      ipcRenderer.removeListener('project:externalChange', listener)
    }
  },
  writeTempPng: (base64: string): Promise<string> => ipcRenderer.invoke('file:writeTempPng', base64),
  // Build a media:// URL the renderer can feed to <video>/<img>.
  mediaUrl: (path: string) => `media://local/?p=${encodeURIComponent(path)}`
}

contextBridge.exposeInMainWorld('api', api)

export type Api = typeof api
