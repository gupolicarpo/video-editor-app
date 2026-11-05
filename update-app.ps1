# Hot-update the INSTALLED app without running the installer.
#
# The installed copy is just Electron + resources/app.asar, so swapping that one
# file is enough for any renderer/main change. Only touch the installer when the
# Electron runtime or a bundled resource (ffmpeg, models) changes.
#
# ONDE fica a instalação já mudou duas vezes, e um caminho fixo errado falha EM
# SILÊNCIO: o script "atualiza" uma pasta que o usuário não abre. Já apontou
# para %LOCALAPPDATA%\Programs\Video Editor (não existia), depois para
# C:\Program Files\Video Editor (também não existia em 05/11/2026 — o app em uso
# era %LOCALAPPDATA%\Programs\Video\Video Editor, confirmado pelo caminho do
# processo aberto). Por isso o destino agora é DESCOBERTO: primeiro o caminho do
# processo em execução (é exatamente o que o usuário está usando), senão toda
# instalação conhecida que existir.
#
# Program Files exige admin. Se der access-denied lá, rode de um PowerShell
# elevado (botão direito → Executar como Administrador).
#
# Usage:  powershell -ExecutionPolicy Bypass -File update-app.ps1

$ErrorActionPreference = 'Stop'
$src = Join-Path $PSScriptRoot 'release\win-unpacked\resources\app.asar'
if (-not (Test-Path $src)) { throw "Build ausente: $src  (rode: npm run build; npx electron-builder --dir)" }

$installDirs = @()
Get-Process 'Video Editor' -ErrorAction SilentlyContinue | ForEach-Object {
  if ($_.Path) { $installDirs += (Split-Path $_.Path) }
}
if (-not $installDirs) {
  $installDirs = @(
    (Join-Path $env:LOCALAPPDATA 'Programs\Video\Video Editor'),
    (Join-Path $env:LOCALAPPDATA 'Programs\Video Editor'),
    (Join-Path $env:ProgramFiles 'Video Editor')
  ) | Where-Object { Test-Path (Join-Path $_ 'resources\app.asar') }
}
$installDirs = @($installDirs | Select-Object -Unique)
if (-not $installDirs) { throw "Nenhuma instalação do Video Editor encontrada. Abra o app e rode de novo (o caminho é lido do processo)." }
Write-Output ("instalação(ões) alvo: " + ($installDirs -join '; '))

# --- Protect the user's project BEFORE touching anything ---------------------
# This script used to Stop-Process -Force the running app. That kills it with no
# chance to flush the autosave, so any edit newer than the last autosave write
# was simply gone — and a project wiped that way has no undo. Never force-kill
# again: ask, wait, and abort rather than risk the work.
$userData = Join-Path $env:APPDATA 'video-editor-app'
$autosave = Join-Path $userData 'autosave.vedit.json'
if (Test-Path $autosave) {
  $stamp  = Get-Date -Format 'yyyy-MM-dd_HHmmss'
  $safeDir = Join-Path $userData 'project-backups'
  New-Item -ItemType Directory -Force $safeDir | Out-Null
  Copy-Item $autosave (Join-Path $safeDir "autosave_$stamp.vedit.json") -Force
  # Keep the 20 most recent; these are small JSON files.
  Get-ChildItem $safeDir -Filter 'autosave_*.vedit.json' |
    Sort-Object LastWriteTime -Descending | Select-Object -Skip 20 | Remove-Item -Force
  Write-Output "backup do projeto salvo em: $safeDir"
}

# The file is locked while the app runs. Ask it to close, then WAIT — if it is
# still up, stop and let the user save, instead of killing their session.
$running = Get-Process 'Video Editor' -ErrorAction SilentlyContinue
if ($running) {
  Write-Output 'Fechando o Video Editor (salve seu projeto se ele perguntar)...'
  $running | ForEach-Object { $_.CloseMainWindow() | Out-Null }
  for ($i = 0; $i -lt 20 -and (Get-Process 'Video Editor' -ErrorAction SilentlyContinue); $i++) {
    Start-Sleep -Milliseconds 500
  }
  if (Get-Process 'Video Editor' -ErrorAction SilentlyContinue) {
    throw "O Video Editor ainda esta aberto. Feche-o manualmente (salvando o projeto) e rode de novo. NAO vou fecha-lo a forca para nao perder edicoes nao salvas."
  }
}

foreach ($dir in $installDirs) {
  $dst = Join-Path $dir 'resources\app.asar'
  # Keep one rollback copy — a bad asar would otherwise leave no way back.
  if (Test-Path $dst) { Copy-Item $dst "$dst.bak" -Force }
  Copy-Item $src $dst -Force
  $size = [math]::Round((Get-Item $dst).Length / 1MB, 1)
  Write-Output "app.asar atualizado ($size MB) em $dir"
}

Start-Process (Join-Path $installDirs[0] 'Video Editor.exe')
Write-Output 'app reaberto'
