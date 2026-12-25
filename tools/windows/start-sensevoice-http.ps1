#requires -RunAsAdministrator
# Starts the official FunASR GGUF HTTP wrapper for the existing Windows CUDA SenseVoice runtime.
# The unauthenticated listener is restricted by Windows Firewall to the Unraid host (192.168.0.2).

$ErrorActionPreference = "Stop"

$root = "I:\AI\ASR\SenseVoice"
$binary = Join-Path $root "runtime\llama-funasr-sensevoice.exe"
$model = "I:\AI\Models\SenseVoice\sensevoice-small-q8.gguf"
$vad = "I:\AI\Models\SenseVoice\fsmn-vad.gguf"
$serverDir = Join-Path $root "server"
$serverScript = Join-Path $serverDir "funasr_gguf_server.py"
$workDir = Join-Path $root "tmp"
$port = 9001
$firewallRule = "Guifen SenseVoice HTTP 9001 from Unraid"

$sourceCommit = "414a50e35713c11d500c0dfe38741a028a8dfab3"
$sourceUrl = "https://raw.githubusercontent.com/modelscope/FunASR/$sourceCommit/runtime/llama.cpp/server/funasr_gguf_server.py"

foreach ($path in @($binary, $model, $vad)) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        throw "Required SenseVoice file not found: $path"
    }
}

$python = Get-Command python -ErrorAction Stop
$pythonVersion = (& $python.Source --version 2>&1 | Out-String).Trim()
if ($pythonVersion -notmatch "^Python 3\.(9|1[0-9])(?:\.|$)") {
    throw "Python 3.9+ is required for the official wrapper. Detected: $pythonVersion"
}

New-Item -ItemType Directory -Force -Path $serverDir, $workDir | Out-Null
Invoke-WebRequest -Uri $sourceUrl -OutFile $serverScript -UseBasicParsing

if (-not (Get-NetFirewallRule -DisplayName $firewallRule -ErrorAction SilentlyContinue)) {
    New-NetFirewallRule -DisplayName $firewallRule -Direction Inbound -Action Allow -Protocol TCP -LocalPort $port -RemoteAddress "192.168.0.2" -Profile Private | Out-Null
}

Write-Host "FunASR GGUF wrapper: $serverScript"
Write-Host "Python: $pythonVersion"
Write-Host "Listening on 0.0.0.0:$port; Windows Firewall allows only 192.168.0.2."
Write-Host "Health endpoint (from the Windows host): http://127.0.0.1:$port/health"
Write-Host "Press Ctrl+C to stop the service."

& $python.Source $serverScript --host 0.0.0.0 --port $port --binary $binary --model $model --vad $vad --backend cuda --work-dir $workDir --timeout 600

if ($LASTEXITCODE -ne 0) {
    throw "FunASR GGUF HTTP server exited with code $LASTEXITCODE"
}
