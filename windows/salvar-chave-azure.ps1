# Salva a chave do Azure Speech para a voz dos oculos (pt-BR-AntonioNeural).
# Uso: powershell -ExecutionPolicy Bypass -File C:\Ferramentas\visionclaude-glasses\windows\salvar-chave-azure.ps1
# A chave que voce cola NAO aparece na tela; vai so para um arquivo com acesso so do seu usuario.
$ErrorActionPreference = 'Stop'
$estado = Join-Path $env:USERPROFILE '.claude\channels\visionclaude'
$keyArq = Join-Path $estado '.azure-speech-key'
$regArq = Join-Path $estado '.azure-speech-region'
New-Item -ItemType Directory -Force $estado | Out-Null

$reg = Read-Host 'Regiao do recurso Speech (ex.: brazilsouth; Enter para brazilsouth)'
if ([string]::IsNullOrWhiteSpace($reg)) { $reg = 'brazilsouth' }
$reg = $reg.Trim().ToLower()
if ($reg -notmatch '^[a-z0-9]{3,30}$') { throw 'Regiao invalida (use so letras minusculas e numeros, como brazilsouth).' }

$seguro = Read-Host 'Cole a chave (KEY 1) do recurso Speech e aperte Enter' -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($seguro)
try { $chave = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
$chave = $chave.Trim()
if ($chave.Length -lt 20) { throw 'A chave parece curta demais. Nada foi salvo.' }

# Primeiro cria o arquivo vazio e fecha o acesso so para o dono; so depois escreve a chave.
foreach ($a in @($keyArq, $regArq)) {
  [IO.File]::WriteAllText($a, '', (New-Object System.Text.UTF8Encoding($false)))
  & icacls $a /inheritance:r /grant:r "$($env:USERNAME):(F)" | Out-Null
}
[IO.File]::WriteAllText($keyArq, $chave, (New-Object System.Text.UTF8Encoding($false)))
[IO.File]::WriteAllText($regArq, $reg, (New-Object System.Text.UTF8Encoding($false)))
$chave = $null
Write-Host "Pronto. Chave salva em $keyArq (so voce acessa) e regiao $reg." -ForegroundColor Green
Write-Host 'Na proxima vez que abrir iniciar-visionclaude.ps1, a voz Azure entra sozinha (o VoiceStudio nao e ligado).'
