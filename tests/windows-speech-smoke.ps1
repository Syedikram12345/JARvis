$ErrorActionPreference = 'Stop'

if ($env:OS -ne 'Windows_NT') {
  throw 'This smoke test requires Windows PowerShell on Windows.'
}

$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$helper = Join-Path $root 'desktop\generated\JarvisSpeech.exe'
if (-not (Test-Path -LiteralPath $helper -PathType Leaf)) {
  throw 'Speech helper is not built. Run npm run build:speech first.'
}
Write-Output 'Compiled speech-helper smoke probes: JarvisSpeech.exe --listen --check, then JarvisSpeech.exe --voices.'

$recognitionOutput = & $helper --listen --check
if ($LASTEXITCODE -ne 0) { throw 'Offline recognizer check failed to run.' }
$recognition = ($recognitionOutput -join "`n") | ConvertFrom-Json
if (-not $recognition.ok) { throw $recognition.message }

$voiceOutput = & $helper --voices
if ($LASTEXITCODE -ne 0) { throw 'Offline voice check failed to run.' }
$voiceStatus = ($voiceOutput -join "`n") | ConvertFrom-Json
if (-not $voiceStatus.ok -or @($voiceStatus.voices).Count -eq 0) {
  throw 'No Windows offline speech voices are installed. Add a voice in Windows Settings.'
}

Write-Output "Offline recognizer available for $($recognition.languages -join ', '); $(@($voiceStatus.voices).Count) speech voice(s) installed. No microphone was opened."
