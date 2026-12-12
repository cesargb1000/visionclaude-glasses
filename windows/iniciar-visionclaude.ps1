# Inicia a sessao travada dos oculos (OS-154, modelo do 34 + ajustes do 23).
# Rodar numa janela propria do Terminal, aberta a mao. NAO rodar dentro de "bws run".
# Nao e rotina: nao agendar sem o "sim" do Cesar.
# Uso: powershell -ExecutionPolicy Bypass -File C:\Ferramentas\visionclaude-glasses\windows\iniciar-visionclaude.ps1
param([switch]$SoPreparar)  # -SoPreparar: gera arquivos e mostra o IP, sem abrir o Claude (para teste)
$ErrorActionPreference = 'Stop'

$sessao = 'C:\Ferramentas\visionclaude-session'
$perfil = 'C:\Ferramentas\visionclaude-config'
$estado = Join-Path $env:USERPROFILE '.claude\channels\visionclaude'
$inbox  = Join-Path $estado 'inbox'
$tokenArq = Join-Path $estado '.channel-token'
$server = 'C:\Ferramentas\visionclaude-glasses\ClaudeVision\channel\server.ts'
$dados  = 'C:\Ferramentas\visionclaude-glasses\DADOS-DO-IPHONE.txt'
$porta  = 18790

# 0) Voz do PC (VoiceStudio, local e gratis). Se estiver instalado, liga so em 127.0.0.1 e espera ficar pronto.
#    Sem ele (ou se nao subir), o servidor segue sem voz do PC e o app usa a voz do iPhone.
$vsDir  = 'C:\Ferramentas\voicestudio'
$vsCli  = Join-Path $vsDir 'app\resources\cli\voicestudio.exe'
$vsUrl  = 'http://127.0.0.1:3900'
$vozPC  = $false
$vsVoz  = '52129167'   # voz "Jarvis RogerioM" (narrador LibriVox, dominio publico, pt-BR), escolhida pelo Cesar em 12/12/2026; recriada na versao 0.6.1 (id novo)
function Test-VoiceStudio { try { (Invoke-RestMethod -Uri "$vsUrl/health" -TimeoutSec 3).status -eq 'ok' } catch { $false } }
# Voz Azure (pt-BR-AntonioNeural): se a chave foi salva (windows\salvar-chave-azure.ps1), usa ela e NAO liga o VoiceStudio.
# A chave fica so neste arquivo (acesso so do dono); o servidor le o arquivo, ela nunca vai para o .mcp.json nem para a tela.
$azKeyArq = Join-Path $estado '.azure-speech-key'
$azRegArq = Join-Path $estado '.azure-speech-region'
$usaAzure = Test-Path $azKeyArq
$azRegiao = 'brazilsouth'
if ($usaAzure) {
  if (Test-Path $azRegArq) { $r = (Get-Content $azRegArq -Raw).Trim(); if ($r -match '^[a-z0-9-]{3,30}$') { $azRegiao = $r } }
  & icacls $azKeyArq /inheritance:r /grant:r "$($env:USERNAME):(F)" | Out-Null
  Write-Host "Voz do PC: Azure (pt-BR-AntonioNeural, regiao $azRegiao). VoiceStudio nao sera ligado." -ForegroundColor Green
}
if (-not $usaAzure -and (Test-Path $vsCli)) {
  if (-not (Test-VoiceStudio)) {
    Write-Host 'Ligando o VoiceStudio (voz do PC)...'
    # Qualquer comando que precisa do motor sobe o VoiceStudio em segundo plano (so neste computador).
    Start-Process -FilePath $vsCli -ArgumentList 'status' -WindowStyle Hidden
    Start-Process -FilePath $vsCli -ArgumentList 'engines','list' -WindowStyle Hidden
    for ($i = 0; $i -lt 60 -and -not (Test-VoiceStudio); $i++) { Start-Sleep -Seconds 2 }
  }
  $vozPC = Test-VoiceStudio
  if ($vozPC) {
    Write-Host 'Voz do PC (VoiceStudio): no ar. Aquecendo o modelo (a primeira vez demora, depois ~1 s por frase)...' -ForegroundColor Green
    # Sem o aquecimento, a 1a resposta passaria de 4 s e sairia com a voz do iPhone.
    try {
      $corpo = [Text.Encoding]::UTF8.GetBytes('{"text":"Pronto.","language_code":"pt-BR","model_id":"eleven_multilingual_v2"}')
      Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$vsUrl/elevenlabs/v1/text-to-speech/${vsVoz}?output_format=mp3_44100_128" -ContentType 'application/json' -Body $corpo -TimeoutSec 180 | Out-Null
    } catch { Write-Host 'AVISO: aquecimento da voz falhou; a 1a frase pode sair com a voz do iPhone.' -ForegroundColor Yellow }
  }
  else { Write-Host 'AVISO: VoiceStudio nao subiu. Os oculos vao falar com a voz do iPhone.' -ForegroundColor Yellow }
}

# 1) Bun
$bun = $null
$cmd = Get-Command bun -ErrorAction SilentlyContinue
if ($cmd) { $bun = $cmd.Source }
if (-not $bun) {
  $achado = Get-ChildItem (Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Packages') -Recurse -Filter bun.exe -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($achado) { $bun = $achado.FullName }
}
if (-not $bun) { throw 'Bun nao encontrado. Instale com: winget install Oven-sh.Bun' }

# 2) IP e nome da Tailscale (o servidor escuta so nele; sem Tailscale, so neste computador)
$ts = 'C:\Program Files\Tailscale\tailscale.exe'
$ip = $null; $nome = $null
if (Test-Path $ts) {
  try { $ip = (& $ts ip -4 2>$null | Select-Object -First 1) } catch {}
  try { $st = & $ts status --json 2>$null | ConvertFrom-Json; $nome = $st.Self.DNSName.TrimEnd('.') } catch {}
}
if ($ip) { $host_ = $ip } else { $host_ = '127.0.0.1'; Write-Host 'AVISO: Tailscale desligada ou nao achada. O servidor vai escutar so neste computador (127.0.0.1); o iPhone nao vai conseguir conectar.' -ForegroundColor Yellow }

# 3) Token (cria se nao existir; mesmo formato do servidor: 32 caracteres hex)
New-Item -ItemType Directory -Force $inbox | Out-Null
if (-not (Test-Path $tokenArq) -or ((Get-Content $tokenArq -Raw).Trim().Length -lt 16)) {
  $bytes = New-Object byte[] 16
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  [System.IO.File]::WriteAllText($tokenArq, (($bytes | ForEach-Object { $_.ToString('x2') }) -join ''))
}
# Arquivo so do Cesar com o que digitar no iPhone (token nao e impresso na tela)
$token = (Get-Content $tokenArq -Raw).Trim()
$texto = @(
  'Dados para o app VisionClaude no iPhone (arquivo so seu, nao compartilhe)',
  '',
  "Servidor (em casa e fora, com Tailscale ligada no iPhone): $nome",
  "IP da Tailscale deste PC: $ip   porta: $porta",
  "Chave do canal: $token",
  '',
  'O iOS bloqueia IP 100.x em http; use o nome .ts.net em "Servidor" (e em "Servidor fora de casa", se usar).'
)
Set-Content -Path $dados -Value $texto -Encoding UTF8
& icacls $dados /inheritance:r /grant:r "$($env:USERNAME):(F)" | Out-Null

# 4) .mcp.json da sessao, gerado com o IP e o caminho do bun deste PC
$mcp = [ordered]@{ mcpServers = [ordered]@{ visionclaude = [ordered]@{
  command = $bun
  args = @($server)
  env = [ordered]@{
    VISIONCLAUDE_HOST = $host_
    VISIONCLAUDE_PORT = "$porta"
    VISIONCLAUDE_NO_BROWSER = '1'
    VISIONCLAUDE_TZ = 'America/Sao_Paulo'
    VISIONCLAUDE_INBOX_DAYS = '7'
    USERPROFILE = $env:USERPROFILE
  } } } }
if ($usaAzure) {
  $mcp.mcpServers.visionclaude.env['VISIONCLAUDE_TTS_PROVIDER'] = 'azure'
  $mcp.mcpServers.visionclaude.env['VISIONCLAUDE_AZURE_REGION'] = $azRegiao
  $mcp.mcpServers.visionclaude.env['VISIONCLAUDE_AZURE_VOICE'] = 'pt-BR-AntonioNeural'
} elseif ($vozPC) {
  $mcp.mcpServers.visionclaude.env['VISIONCLAUDE_TTS_URL'] = $vsUrl
  $mcp.mcpServers.visionclaude.env['VISIONCLAUDE_TTS_LANG'] = 'pt-BR'
  $mcp.mcpServers.visionclaude.env['VISIONCLAUDE_TTS_VOICE'] = $vsVoz
}
# OS-154f: se a configuracao da Alexa tem "activityDb", os oculos tambem gravam nesse registro compartilhado (where_ = Glasses).
$confAlexa = Join-Path $env:USERPROFILE '.claude\channels\visionclaude-alexa\alexa-config.json'
if (Test-Path $confAlexa) {
  try {
    $ca = Get-Content $confAlexa -Raw | ConvertFrom-Json
    if ($ca.activityDb) { $mcp.mcpServers.visionclaude.env['VISIONCLAUDE_ACTIVITY_DB'] = [string]$ca.activityDb }
  } catch {}
}
[IO.File]::WriteAllText((Join-Path $sessao '.mcp.json'), ($mcp | ConvertTo-Json -Depth 6), (New-Object System.Text.UTF8Encoding($false)))

# 5) Ambiente da sessao travada
# Perfil separado do Claude Code: sem os MCPs, plugins, skills, ganchos, CLAUDE.md e memoria do Cesar.
$env:CLAUDE_CONFIG_DIR = $perfil
$env:ENABLE_CLAUDEAI_MCP_SERVERS = 'false'
$env:CLAUDE_CODE_MCP_ALLOWLIST_ENV = '1'
$env:ENABLE_TOOL_SEARCH = 'false'
$env:CLAUDE_CODE_DISABLE_AUTO_MEMORY = '1'
Remove-Item Env:ANTHROPIC_API_KEY -ErrorAction SilentlyContinue
Remove-Item Env:ANTHROPIC_AUTH_TOKEN -ErrorAction SilentlyContinue
Remove-Item Env:CLAUDE_CODE_OAUTH_TOKEN -ErrorAction SilentlyContinue

Write-Host ''
Write-Host "Servidor dos oculos: http://${host_}:$porta   (painel: abre no mesmo endereco, http://${host_}:$porta, nao em localhost)" -ForegroundColor Green
if ($nome) { Write-Host "Nome para o iPhone: $nome" }
Write-Host "Token e dados do iPhone: $dados (abra esse arquivo; o token nao aparece aqui)"
Write-Host 'Na abertura, responda "I am using this for local development" (aviso do canal de desenvolvimento).'
Write-Host ''

if ($SoPreparar) { Write-Host 'Modo -SoPreparar: Claude nao foi aberto.'; return }
Set-Location $sessao

# --tools: so Read e WebSearch entre as ferramentas internas.
# --add-dir: leitura so da pasta das fotos dos oculos.
# --disable-slash-commands: sem skills nem comandos.
& claude --model sonnet `
  --permission-mode dontAsk `
  --tools "Read,WebSearch" `
  --add-dir $inbox `
  --disable-slash-commands `
  --dangerously-load-development-channels server:visionclaude
