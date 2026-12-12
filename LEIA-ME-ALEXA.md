# Falar com o Claude pela Alexa (Echo)

Em uma frase: você fala com a Alexa, ela manda para um "carteiro" grátis na internet (Cloudflare), e o seu PC, que só liga para fora, pega o recado, pergunta ao Claude e devolve a resposta. Nada fica aberto no seu PC.

Custo: zero. **Não coloque cartão na Cloudflare** (assim nunca existe cobrança).

Estado hoje: tudo construído e testado no PC. **Nada está publicado.** Só se publica com o seu "sim".

## O que a Alexa faz
- Com a **sua voz reconhecida**: pesquisa na internet, lê arquivos da pasta `C:\Ferramentas\visionclaude-alexa-session\leitura` (e de uma pasta extra, se você liberar) e lembra do que você falou nos óculos nas últimas 24 horas (sem fotos e sem assunto de empresa, saúde ou dinheiro).
- Com **outra voz** (visita, TV, gravação) ou se a sua voz ainda não estiver cadastrada: responde só "Não reconheci a sua voz. Cadastre a sua voz no app Alexa." e **não chama o Claude**.
- Nunca roda comando, grava arquivo, abre e-mail, Drive ou ferramenta da empresa.
- Resposta com caminho de pasta, chave ou trecho das instruções é trocada por "Não posso dizer isso."

## Quem faz o quê
- **Você sozinho** (partes A e D): criar contas, aceitar termos, autorizar no navegador, cadastrar a voz, falar com a Alexa. Senha e código de verificação são só seus.
- **Você junto comigo** (parte C, o "modo cadastro"): eu conduzo, passo a passo, na conversa. Você só faz o que eu pedir ("diga isto para a Alexa").
- **O time**: confere tudo antes de ligar e roda o teste final.

## A. Contas (você sozinho)
1. Crie uma conta grátis em https://dash.cloudflare.com/sign-up com o seu e-mail pessoal. Ligue a verificação em duas etapas. Não cadastre cartão.
2. Entre em https://developer.amazon.com/alexa/console/ask com a **mesma conta Amazon do Echo** e aceite os termos.
3. No app Alexa do celular, cadastre a sua voz: Mais > Configurações > Conta > Voz reconhecida. (Se não existir em português na sua conta, a Alexa fica sempre no modo "não reconheci a sua voz": seguro, só não responde.)
4. Avise no chat que terminou. Os próximos passos precisam do seu "sim" para instalar o programa da Cloudflare e para colocar o carteiro no ar (primeira vez que algo seu fica na internet).

## B. Instalar e entrar (você autoriza, eu rodo)
5. Depois do seu "sim": instalo o programa da Cloudflare (`npm install` na pasta `alexa\worker`).
6. Rodo o login da Cloudflare. **Você** clica em "Allow" na janela do navegador que abrir.
7. Crio a skill na Amazon com os arquivos prontos da pasta `alexa\skill` (você cola quando eu pedir, ou eu colo com você olhando). Anoto o Skill ID.

Depois de publicar uma versão nova do Worker, feche e abra a janela da Alexa (o PC desconecta e reconecta). Enquanto o PC fica conectado, a Cloudflare pode continuar rodando a versão antiga; só vale a nova depois que a conexão cai e volta. (Visto no ar em 12/12/2026.)

## C. Modo cadastro (eu conduzo junto com você, em ordem, sem voltar atrás)
8. Eu ligo o modo cadastro e coloco o carteiro no ar (precisa do seu "sim" explícito aqui).
9. Eu mando o token do PC para o carteiro pelo comando `iniciar-alexa.ps1 -EnviarToken` (passa direto, sem aparecer na tela nem na área de transferência).
10. Eu peço: diga para a Alexa "abrir Claude". Ela responde "Cadastro feito".
11. Eu busco o seu código de usuário da Alexa (`-CadastrarUsuario`), guardo no carteiro e **desligo o modo cadastro**.
12. Eu peço: sozinho na sala, diga "Alexa, pergunte ao Claude quero saber que dia é hoje". Em seguida gravo a sua voz na configuração (`-CadastrarVoz`).

## D. Usar (você sozinho)
13. Abra um Terminal e rode: `powershell -ExecutionPolicy Bypass -File C:\Ferramentas\visionclaude-glasses\windows\iniciar-alexa.ps1`
14. Na primeira vez, entre no Claude e responda **"I am using this for local development"**. Deixe a janela aberta. Janela fechada = Alexa desligada ("O Claude está desligado agora").
15. Fale: "Alexa, pergunte ao Claude quero saber ..." (ou "me explique ...", "pesquise ..."). Se demorar mais de uns 6 segundos, a Alexa diz "Ainda estou pensando. Diga: e aí." Diga "e aí" e ela fala a resposta.
16. Para a Alexa ler uma pasta sua em C:, abra o script com `-PastaLeitura "C:\caminho\da\pasta"`. Pastas em F, G e I ficam bloqueadas de propósito. Deixe nessa pasta só o que você aceita que a sala ouça.

## Botão de pânico (use qualquer um)
- Feche a janela do Terminal da Alexa no PC. A Alexa passa a dizer "desligado".
- Desative a skill no app Alexa (Mais > Skills e jogos > Suas skills > Desenvolvimento).
- Apague o Worker no painel da Cloudflare (Workers & Pages > claude-alexa > Settings > Delete), ou mude a variável `DESLIGADO` para `1` no mesmo painel.
- Suspeita de vazamento do token: me avise; eu gero um novo e troco.

## Se você desativar e reativar a skill
O código de usuário muda e o carteiro recusa tudo (de propósito). Me avise e eu refaço a parte C.

## Rotinas
A janela só roda aberta à mão. Ligar sozinha com o Windows e apagar automaticamente o registro da Alexa com mais de 30 dias são rotinas novas e só entram com o seu "sim". Enquanto isso, o time apaga à mão, uma vez por mês, as linhas `alexa` do registro.
