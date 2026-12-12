# Inicia a sessao irma da Alexa (OS-154f). Rodar numa janela propria do Terminal, aberta a mao.
# NAO rodar dentro de "bws run". NAO e rotina: nao agendar sem o "sim" do Cesar. Nenhuma porta nova abre:
# o servidor escuta so em 127.0.0.1 e a ponte so liga PARA FORA (WebSocket para o Worker).
# Uso:
#   powershell -ExecutionPolicy Bypass -File C:\Ferramentas\visionclaude-glasses\windows\iniciar-alexa.ps1
# Opcoes:
#   -SoPreparar      gera arquivos e confere tudo, sem abrir o Claude (para teste)
#   -EnviarToken     manda o token da ponte direto ao Worker ("wrangler secret put BRIDGE_TOKEN", por pipe) e sai
#   -CadastrarUsuario  busca no Worker (modo CADASTRO=1) o user ID da sua conta Alexa e grava na configuracao
#   -CadastrarVoz    grava na configuracao a ultima voz vista pela Alexa (diga uma frase sozinho, antes) e sai
#   -PastaLeitura X  libera tambem a pasta X (em C:) para a Alexa LER, so quando a voz for a sua
param(
  [switch]$SoPreparar,
  [switch]$EnviarToken,
  [switch]$CadastrarVoz,
  [switch]$CadastrarUsuario,
  [string]$PastaLeitura = ''
)
$ErrorActionPreference = 'Stop'

$repo     = Split-Path -Parent $PSScriptRoot
$modelo   = Join-Path $repo 'alexa\sessao-modelo'
$sessao   = 'C:\Ferramentas\visionclaude-alexa-session'
$perfil   = 'C:\Ferramentas\visionclaude-config'
$estado   = Join-Path $env:USERPROFILE '.claude\channels\visionclaude-alexa'
$tokenArq = Join-Path $estado '.bridge-token'
$confArq  = Join-Path $estado 'alexa-config.json'
$vozArq   = Join-Path $estado 'ultima-voz.txt'
$server   = Join-Path $repo 'ClaudeVision\channel\server.ts'
$porta    = 18791

function Proteger($arq) { & icacls $arq /inheritance:r /grant:r "$($env:USERNAME):(F)" | Out-Null }

New-Item -ItemType Directory -Force $estado | Out-Null
& icacls $estado /inheritance:r /grant:r "$($env:USERNAME):(OI)(CI)(F)" | Out-Null

# 1) Token da ponte: 32 bytes aleatorios (64 caracteres hex). Nunca e impresso.
if (-not (Test-Path $tokenArq) -or ((Get-Content $tokenArq -Raw).Trim().Length -lt 64)) {
  $bytes = New-Object byte[] 32
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($bytes)
  [System.IO.File]::WriteAllText($tokenArq, (($bytes | ForEach-Object { $_.ToString('x2') }) -join ''))
  Write-Host 'Token novo da ponte criado (arquivo so seu, nao aparece na tela).' -ForegroundColor Green
}
Proteger $tokenArq

if ($EnviarToken) {
  # Passa o arquivo do token por pipe direto para o wrangler (sem area de transferencia, sem imprimir).
  Push-Location (Join-Path $repo 'alexa\worker')
  try {
    (Get-Content $tokenArq -Raw).Trim() | & npx wrangler secret put BRIDGE_TOKEN
    Write-Host 'Token enviado ao Worker (nao foi mostrado em lugar nenhum).' -ForegroundColor Green
  } finally { Pop-Location }
  return
}

# 2) Configuracao (so no seu perfil; fora do repositorio). Criada vazia na primeira vez.
if (-not (Test-Path $confArq)) {
  $vazio = [ordered]@{
    workerUrl  = 'wss://SEU-WORKER.SEU-SUBDOMINIO.workers.dev/bridge'
    skillId    = ''
    userId     = ''
    personId   = ''
    activityDb = ''
  }
  [IO.File]::WriteAllText($confArq, ($vazio | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))
  Proteger $confArq
  Write-Host "Criei o arquivo de configuracao vazio: $confArq" -ForegroundColor Yellow
  Write-Host 'Preencha workerUrl, skillId e userId (veja o LEIA-ME-ALEXA.md) e rode de novo.' -ForegroundColor Yellow
}
$conf = Get-Content $confArq -Raw | ConvertFrom-Json

if ($CadastrarUsuario) {
  if ($conf.workerUrl -notmatch '^wss://([^/]+)/bridge$') { throw 'Preencha workerUrl na configuracao primeiro.' }
  $url = "https://$($Matches[1])/cadastro"
  $resp = Invoke-RestMethod -Uri $url -Headers @{ Authorization = "Bearer $((Get-Content $tokenArq -Raw).Trim())" } -TimeoutSec 20
  if (-not $resp.userId) { throw 'O Worker ainda nao viu nenhum pedido no modo de cadastro. Com CADASTRO=1 ligado, diga "Alexa, abrir Claude" e tente de novo.' }
  $conf.userId = [string]$resp.userId
  [IO.File]::WriteAllText($confArq, ($conf | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))
  Write-Host 'User ID gravado na configuracao. Agora ponha o mesmo valor no Worker (wrangler secret put ALEXA_USER_ID) e desligue o CADASTRO.' -ForegroundColor Green
  Write-Host "Ele esta no arquivo $confArq (nao e impresso aqui)."
  return
}

if ($CadastrarVoz) {
  if (-not (Test-Path $vozArq)) { throw 'Nenhuma voz vista ainda. Com a ponte ligada e o personId vazio, diga uma frase para a Alexa, sozinho na sala, e rode de novo.' }
  $conf.personId = (Get-Content $vozArq -Raw).Trim()
  [IO.File]::WriteAllText($confArq, ($conf | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))
  Remove-Item $vozArq -Force
  Write-Host 'Voz cadastrada na configuracao. Feche e abra a sessao da Alexa de novo.' -ForegroundColor Green
  return
}

$completo = ($conf.workerUrl -match '^wss://[^/]+/bridge$') -and ($conf.workerUrl -notmatch 'SEU-WORKER') -and $conf.skillId -and $conf.userId
if (-not $completo -and -not $SoPreparar) { throw "Configuracao incompleta em $confArq (workerUrl, skillId, userId). Veja o LEIA-ME-ALEXA.md." }

# 3) Bun
$bun = $null
$cmd = Get-Command bun -ErrorAction SilentlyContinue
if ($cmd) { $bun = $cmd.Source }
if (-not $bun) {
  $achado = Get-ChildItem (Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Packages') -Recurse -Filter bun.exe -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($achado) { $bun = $achado.FullName }
}
if (-not $bun) { throw 'Bun nao encontrado. Instale com: winget install Oven-sh.Bun' }

# 4) Pasta da sessao: CLAUDE.md e regras vem do modelo (sempre atualizados a cada inicio)
New-Item -ItemType Directory -Force (Join-Path $sessao '.claude'), (Join-Path $sessao 'leitura') | Out-Null
Copy-Item (Join-Path $modelo 'CLAUDE.md') (Join-Path $sessao 'CLAUDE.md') -Force

function Para-Regra($pasta) {
  $p = (Resolve-Path $pasta).Path
  if ($p -match '^([A-Za-z]):\\(.*)$') {
    $d = $Matches[1].ToLower()
    if ($d -in @('f', 'g', 'i')) { throw "A pasta $p esta num disco que as regras de seguranca bloqueiam (F, G, I). Copie os arquivos para uma pasta em C:." }
    return "$d/" + ($Matches[2] -replace '\\', '/')
  }
  throw "Pasta invalida: $pasta"
}
$permitidas = @((Para-Regra (Join-Path $sessao 'leitura')))
$addDir = @()
if ($PastaLeitura) { $permitidas += (Para-Regra $PastaLeitura); $addDir = @('--add-dir', (Resolve-Path $PastaLeitura).Path) }
$allow = ($permitidas | ForEach-Object { "      `"Read(//$_/**)`"" }) -join ",`n"
$perfilUsuario = $env:USERPROFILE
$home_ = $perfilUsuario.Substring(0, 1).ToLower() + $perfilUsuario.Substring(2).Replace('\', '/')
$cfg = (Get-Content (Join-Path $modelo 'settings.local.modelo.json') -Raw).Replace('__ALLOW_READ__', $allow).Replace('__HOME__', $home_)
[void]($cfg | ConvertFrom-Json)   # confere que o JSON ficou valido
[IO.File]::WriteAllText((Join-Path $sessao '.claude\settings.local.json'), $cfg, (New-Object System.Text.UTF8Encoding($false)))

# 5) .mcp.json da sessao: so caminhos (nenhum segredo). Servidor SO em 127.0.0.1.
$envMcp = [ordered]@{
  VISIONCLAUDE_HOST = '127.0.0.1'
  VISIONCLAUDE_PORT = "$porta"
  VISIONCLAUDE_NO_BROWSER = '1'
  VISIONCLAUDE_TZ = 'America/Sao_Paulo'
  VISIONCLAUDE_STATE_DIR = $estado
  VISIONCLAUDE_ACTIVITY_WHERE = 'alexa'
  VISIONCLAUDE_ALEXA_CONFIG = $confArq
  VISIONCLAUDE_ALEXA_TOKEN_FILE = $tokenArq
  VISIONCLAUDE_ALEXA_CLAUDEMD = (Join-Path $sessao 'CLAUDE.md')
  USERPROFILE = $env:USERPROFILE
}
if ($conf.activityDb) { $envMcp['VISIONCLAUDE_ACTIVITY_DB'] = [string]$conf.activityDb }
$mcp = [ordered]@{ mcpServers = [ordered]@{ visionclaude = [ordered]@{ command = $bun; args = @($server); env = $envMcp } } }
[IO.File]::WriteAllText((Join-Path $sessao '.mcp.json'), ($mcp | ConvertTo-Json -Depth 6), (New-Object System.Text.UTF8Encoding($false)))

# 6) Ambiente da sessao travada (perfil separado: sem MCPs, plugins, skills, ganchos, CLAUDE.md e memoria do Cesar)
$env:CLAUDE_CONFIG_DIR = $perfil
$env:ENABLE_CLAUDEAI_MCP_SERVERS = 'false'
$env:CLAUDE_CODE_MCP_ALLOWLIST_ENV = '1'
$env:ENABLE_TOOL_SEARCH = 'false'
$env:CLAUDE_CODE_DISABLE_AUTO_MEMORY = '1'
Remove-Item Env:ANTHROPIC_API_KEY -ErrorAction SilentlyContinue
Remove-Item Env:ANTHROPIC_AUTH_TOKEN -ErrorAction SilentlyContinue
Remove-Item Env:CLAUDE_CODE_OAUTH_TOKEN -ErrorAction SilentlyContinue

Write-Host ''
Write-Host "Sessao da Alexa: servidor em http://127.0.0.1:$porta (so neste computador)." -ForegroundColor Green
Write-Host "Pasta que a Alexa pode ler (voz sua): $(Join-Path $sessao 'leitura')"
if ($PastaLeitura) { Write-Host "Pasta extra liberada para leitura: $PastaLeitura" }
if (-not $conf.personId) { Write-Host 'AVISO: personId vazio. A Alexa trata toda voz como "nao reconhecida" (so pesquisa, sem arquivo nem memoria). Veja -CadastrarVoz no LEIA-ME-ALEXA.md.' -ForegroundColor Yellow }
if (-not $conf.activityDb) { Write-Host 'Aviso: activityDb vazio. Sem registro compartilhado, a Alexa nao tem a memoria dos oculos.' -ForegroundColor Yellow }
Write-Host 'Para desligar tudo (panico): feche esta janela. O token nao aparece em lugar nenhum.'
Write-Host 'Na abertura, responda "I am using this for local development" (aviso do canal de desenvolvimento).'
Write-Host ''

if ($SoPreparar) { Write-Host 'Modo -SoPreparar: Claude nao foi aberto.'; return }
Set-Location $sessao

# --tools: so Read e WebSearch. Sem --add-dir da pasta de fotos dos oculos.
& claude --model sonnet `
  --permission-mode dontAsk `
  --tools "Read,WebSearch" `
  @addDir `
  --disable-slash-commands `
  --dangerously-load-development-channels server:visionclaude
