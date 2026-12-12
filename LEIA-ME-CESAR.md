# Falar com o Claude pelos óculos: roteiro do começo ao fim

Siga na ordem. Cada passo diz onde: **[no PC]** ou **[no iPhone]**.
Nada daqui gasta dinheiro. O app é grátis, o Sideloadly é grátis, o Apple ID é o gratuito.

Arquivos importantes (no PC):
- App pronto: `C:\Ferramentas\visionclaude-glasses\build\VisionClaude.ipa`
- Script que liga o servidor e o Claude: `C:\Ferramentas\visionclaude-glasses\windows\iniciar-visionclaude.ps1`
- Dados para o iPhone (gerado pelo script): `C:\Ferramentas\visionclaude-glasses\DADOS-DO-IPHONE.txt`

## Parte A: preparar o PC (uma vez)

1. **[no PC] Descobrir o plano do Claude.** Abra https://claude.ai > seu nome (canto) > Configurações > Plano (ou Cobrança). Anote: Pro, Max, Team ou Enterprise.
   - Pro ou Max: o canal funciona sem mais nada.
   - Team ou Enterprise: só funciona depois que um Owner (dono) da organização liga "Channels" em https://claude.ai/admin-settings/claude-code (Configurações da organização > Claude Code > Channels). Se você é o Owner, ligue lá. Se não for, use outra conta Pro/Max no passo 4, ou peça ao Owner para ligar.
2. **[no PC] Instalar o iTunes da Apple** (o Sideloadly precisa dos drivers do iPhone). Use o instalador direto da Apple, não o da Microsoft Store: https://www.apple.com/itunes/download/win64 . Conferi em 11/12/2026: esse link vai direto para `iTunes64Setup.exe` no servidor da Apple (cerca de 200 MB), que é o instalador de fora da Loja. Instale e reinicie o PC se pedir.
3. **[no PC] Tailscale ligada e logada** (o ícone da Tailscale na bandeja deve estar conectado). Faça isto antes do passo 4: o script usa o endereço dela para o iPhone achar o PC de qualquer lugar.
4. **[no PC] Entrar no Claude no perfil separado.** Este Claude dos óculos é separado do seu Claude de trabalho, de propósito (sem seus arquivos, chaves e ferramentas). Abra um Terminal novo (PowerShell) e rode:
   `powershell -ExecutionPolicy Bypass -File C:\Ferramentas\visionclaude-glasses\windows\iniciar-visionclaude.ps1`
   Na primeira vez o Claude pede login: escolha entrar com a conta claude.ai, termine no navegador e volte. Depois aparece um aviso do canal de desenvolvimento: responda **"I am using this for local development"**.
   - O script também gera o arquivo de dados do iPhone e mostra o endereço do servidor.
   - Deixe essa janela aberta enquanto usar os óculos. Para parar, feche a janela.
   - O painel abre no endereço da Tailscale que o script mostra (http://100.x.x.x:18790), não em localhost.

## Parte B: instalar o app no iPhone, pelo Windows

5. **[no PC] Baixar o Sideloadly** só em https://sideloadly.io e instalar.
6. **[no iPhone] Ligar o cabo no PC.** Desbloqueie o iPhone e toque em **Confiar neste computador**.
7. **[no PC] Abrir o Sideloadly.** Escolha o seu iPhone na lista. Em "Apple ID", digite o seu Apple ID (a senha e o código de duas etapas são seus, digite você).
8. **[no PC] Arrastar** `build\VisionClaude.ipa` para a janela do Sideloadly. **Não mexa em nada nas "Advanced Options"** (deixe o Bundle ID como está: o Sideloadly cuida sozinho de deixá-lo único para o seu Apple ID).
9. **[no PC] Clicar em Start.** Se pedir código de duas etapas da Apple, digite. Espere terminar.
10. **[no iPhone] Ligar o Modo Desenvolvedor:** Ajustes > Privacidade e Segurança > Modo Desenvolvedor > ligar. O iPhone reinicia; confirme depois que ligar de novo. (Se a opção não aparecer, faça antes o passo 9: ela só aparece depois de instalar um app assim.)
11. **[no iPhone] Confiar no app:** Ajustes > Geral > VPN e Gerenciamento de Dispositivo > toque no seu Apple ID > **Confiar**.

## Parte C: Tailscale e dados no iPhone

12. **[no iPhone] Instalar a Tailscale** (App Store) e entrar com a **mesma conta** que o PC usa. Deixe ligada.
13. **[no PC e no iPhone] Levar a chave do canal sem digitar 32 caracteres.** A chave está no arquivo `DADOS-DO-IPHONE.txt` (o script cria e protege o arquivo). Não mande por WhatsApp nem por e-mail. O caminho seguro é o Taildrop da própria Tailscale (vai direto de aparelho a aparelho, criptografado):
    - **[no PC]** No Terminal: `& "C:\Program Files\Tailscale\tailscale.exe" file cp C:\Ferramentas\visionclaude-glasses\DADOS-DO-IPHONE.txt NOME-DO-SEU-IPHONE:` (o nome do iPhone aparece em `tailscale status`; não esqueça os dois pontos no fim).
    - **[no iPhone]** Abra o app Tailscale, toque no aviso de arquivo recebido e salve em Arquivos. Abra o .txt, segure o dedo sobre a chave, escolha Copiar.
    - Depois de colar no app (passo 14), apague o arquivo do iPhone.
    - Não testei o Taildrop (sem iPhone aqui). Se falhar, abra o .txt no PC e digite a chave no iPhone. QR code não é viável sem instalar programa novo no PC.

## Parte D: configurar o app VisionClaude

14. **[no iPhone] Abrir o VisionClaude** e permitir Bluetooth, microfone, câmera, reconhecimento de voz e rede local. Toque na engrenagem e preencha em **Configurações**:
    - **Servidor:** o nome `.ts.net` do PC que está em `DADOS-DO-IPHONE.txt` (use o nome, não o IP 100.x: o iOS bloqueia IP em http).
    - **Servidor fora de casa:** deixe vazio (o mesmo nome serve em casa e fora, com a Tailscale ligada).
    - **Porta:** 18790.
    - **Chave do canal:** cole a chave copiada no passo 13.
    - **Escuta:** "Só com Hey Claude". **Idioma:** Português (Brasil).
    - **Botão de captura fala com o Claude:** deixe **desligado** (botão e touchpad ficam só com a Meta: música, foto, vídeo).
    - Toque em **Testar conexão**: deve aparecer "OK". Depois, **Conectar**.
    - Em **Óculos Meta Ray-Ban**: toque em **Conectar os óculos pelo app Meta AI**, aprove no Meta AI, volte, e em **Fonte da câmera** escolha **Meta Ray-Ban**.
15. **[no iPhone] Modo de Desenvolvedor no app Meta AI** (você já fez em 11/12): confira que continua ligado (atualizações podem desligar). Reinicie os óculos pela chave de energia se pedir.

## Como usar

- Diga **"Hey Claude"** e depois o pedido. Nada vai ao PC sem essa palavra, e depois de cada resposta o app volta a só esperar por ela. A escuta da palavra é feita no iPhone (no aparelho, quando o iOS suporta português).
- **Um toque** no touchpad pausa (a música volta à qualidade normal). **"Encerrar Claude"** faz o mesmo. Para retomar, diga **"Hey Claude"**.
- Câmera: "olha isso", "o que é isto".
- Touchpad e botão de captura continuam sendo da Meta.
- O reconhecimento pode escrever "Claude" de outro jeito (ex.: um nome de pessoa). Se o "Hey Claude" falhar com frequência, diga mais pausado; de propósito não aceitamos "Cláudio"/"Cláudia", para uma conversa com outra pessoa nunca mandar nada ao PC.

## Voz do PC (VoiceStudio) e os dois estados

- **Voz do PC:** o VoiceStudio (instalado em `C:\Ferramentas\voicestudio`, grátis, só neste PC; modelo OmniVoice, licença não comercial, uso pessoal) gera a voz da resposta. O `iniciar-visionclaude.ps1` liga ele sozinho (só em 127.0.0.1), aquece o modelo e passa a voz brasileira clonada (referência CC0, hoje "BR cadu") ao servidor. O app pede a voz frase por frase: a 1ª fala em cerca de 3 s e as outras vêm enquanto ela toca; uma frase que falhar sai com a voz do iPhone. No app: Configurações > Voz > **Voz do PC (VoiceStudio)**, ligada por padrão. Se uma frase demorar mais de 8 segundos ou falhar, só ela sai com a voz do iPhone (a "premium" se estiver baixada, senão a "aprimorada"). As opções de voz para escolher estão em `C:\Ferramentas\voicestudio\opcao-1.mp3` a `opcao-3.mp3`.
- **Voz da Microsoft (Azure, pt-BR-AntonioNeural), a preferida:** crie o recurso Speech no Azure (plano gratuito F0, 500 mil caracteres por mês) e rode uma vez `powershell -ExecutionPolicy Bypass -File C:\Ferramentas\visionclaude-glasses\windows\salvar-chave-azure.ps1`. Ele pede a região (ex.: brazilsouth) e a chave, que você cola sem ela aparecer na tela; fica num arquivo só seu em `C:\Users\cesar\.claude\channels\visionclaude\.azure-speech-key`. Com esse arquivo, o `iniciar-visionclaude.ps1` usa a voz Azure e não liga o VoiceStudio. Sem o arquivo, segue com o VoiceStudio. Se a Azure falhar ou passar de 8 s numa frase, só aquela frase sai com a voz do iPhone.
- **Dois estados, sem meio-termo:**
  - **ATIVO:** depois de dizer "Jarvis", tudo o que você falar vai ao Claude, sem repetir o nome. O microfone dos óculos fica ligado.
  - **PAUSADO:** a sessão dos óculos fica pausada, o microfone dos óculos fica livre e a música volta à qualidade normal. Só o iPhone escuta a palavra "Jarvis". Nada é enviado.
  - Vai para PAUSADO com "Encerrar Jarvis", com um toque no touchpad, ou sozinho quando passam 15 segundos sem fala depois da última resposta. Um som curto avisa. O tempo muda em Configurações > Voz (0 = sem limite).
  - O app abre PAUSADO e vai para ATIVO quando você diz "Jarvis".

## Se o iPhone não conectar ao PC (firewall)

O Windows pode barrar a porta 18790. A solução existe (`windows\firewall-modelo-NAO-RODAR.ps1`: abre a porta só para a rede Tailscale), mas muda configuração de segurança e precisa do seu sim. Se o "Testar conexão" falhar com a Tailscale ligada nos dois, a sessão do Claude vai perguntar: *"aplico a regra só da Tailscale? sim/não"*. Responda **sim** ou **não**.

## Se o canal não abrir

- Aviso de canais desativados pela organização, ou o Claude abre mas não recebe nada: é o plano Team/Enterprise sem "Channels" ligado (passo 1). Peça ao Owner ou use uma conta Pro/Max.
- Confira que a janela do script segue aberta e que você respondeu "I am using this for local development".
- Se o PC reiniciou, rode o script de novo (passo 4) e toque em **Conectar** no app.

## Renovar a cada 7 dias

Apple ID gratuito vale 7 dias. Perto do vencimento (ou se o app não abrir): **[no PC]** conecte o iPhone, abra o Sideloadly e instale o mesmo .ipa de novo (os ajustes ficam). Dá para ligar o **Auto-Refresh** do Sideloadly: com o programa aberto no PC e o iPhone na mesma rede Wi-Fi, ele renova sozinho.

## Gerar versão nova do app

1. https://github.com/cesargb1000/visionclaude-glasses/actions > "Build iOS (unsigned IPA)" > **Run workflow**.
2. Se a fila do macOS estiver lotada (job "queued" e cancela em 15 min), escreva `macos-26-intel` no campo "Runner" e rode de novo.
3. Quando ficar verde, baixe o artefato **VisionClaude-ipa** (zip com o .ipa), troque o arquivo em `build\VisionClaude.ipa` e refaça os passos 6 a 9.

## Observações

- Modo de teste da Meta (MetaAppID = 0): funciona nos seus óculos com o Modo de Desenvolvedor ligado.
- Vídeo dos óculos pelo Bluetooth (qualidade menor). O vídeo por Wi-Fi exige conta Apple paga e está desligado.
- O Claude dos óculos só pode ler arquivos e pesquisar na web; não mexe nos seus arquivos de trabalho.
