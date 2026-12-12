# Falar com o Claude pela Alexa (Echo): roteiro do César

Como funciona, em uma frase: você fala com a Alexa, ela manda para um "carteiro" grátis na internet (Cloudflare), e o seu PC, que **só liga para fora**, pega o recado, pergunta ao Claude e devolve a resposta. Nada fica aberto no seu PC.

Nada daqui gasta dinheiro. **Não coloque cartão na Cloudflare** (assim nunca existe cobrança).

Estado de hoje: tudo foi construído e testado no PC, mas **nada foi publicado**. Os passos abaixo são os seus. O time já deixou tudo pronto para colar.

## O que a Alexa pode e não pode
- Pode: pesquisar na internet e responder falando (uma a três frases).
- Com a **sua voz reconhecida**: também pode ler arquivos da pasta `C:\Ferramentas\visionclaude-alexa-session\leitura` (e de uma pasta extra que você liberar) e lembrar do que você falou nos óculos nas últimas 24 horas (sem fotos e sem assunto de empresa, saúde ou dinheiro).
- **Voz não reconhecida** (visita, TV): só pesquisa na internet. Não lê arquivo e não conta nada dos óculos.
- Nunca: rodar comando, gravar arquivo, abrir e-mail, Drive ou qualquer ferramenta da empresa.
- A resposta com caminho de pasta, chave ou trecho das instruções é trocada por "Não posso dizer isso." antes de a Alexa falar.

## Passos (nesta ordem)

### 1. Cloudflare (conta pessoal, grátis, sem cartão)
1. Crie uma conta em https://dash.cloudflare.com/sign-up com o seu e-mail pessoal. Ligue a verificação em duas etapas. **Não cadastre cartão.**
2. No PC, abra o Terminal na pasta `C:\Ferramentas\visionclaude-glasses\alexa\worker` e rode `npm install` (instala o programa da Cloudflare, o "wrangler"). Esse passo foi deixado para você aprovar, porque instala programa.
3. Rode `npx wrangler login`. O navegador abre; você clica em **Allow**.

### 2. Skill na Amazon (modo desenvolvimento)
1. Entre em https://developer.amazon.com/alexa/console/ask com a **mesma conta Amazon do Echo** e aceite os termos.
2. **Create Skill**: nome `Claude`, idioma **Portuguese (BR)**, tipo **Custom**, hospedagem **Provision your own**, modelo **Start from scratch**.
3. Em **Interaction Model > JSON Editor**, cole o conteúdo de `alexa\skill\interaction-model-pt-BR.json` e clique **Save** e **Build**. (Invocação "claude". Se a Amazon recusar o nome, troque `invocationName` por outro, como "assistente claude"; a decisão do nome é sua.)
4. Em **Endpoint**, escolha **HTTPS** e, depois do passo 3 abaixo, cole o endereço do Worker + `/alexa` (ex.: `https://claude-alexa.SEU-SUBDOMINIO.workers.dev/alexa`). Tipo de certificado: "My development endpoint is a sub-domain of a domain that has a wildcard certificate". Se o teste reclamar do certificado, use "My endpoint has a certificate from a trusted certificate authority".
5. Anote o **Skill ID** (aparece na lista de skills, começa com `amzn1.ask.skill.`).
- Alternativa com ASK CLI: o arquivo `alexa\skill\skill.json` é o manifesto (troque o endereço `SEU-WORKER.SEU-SUBDOMINIO`).

### 3. Colocar o Worker no ar (primeira exposição pública: só com o seu "sim")
No Terminal, em `alexa\worker`:
1. `npx wrangler secret put ALEXA_SKILL_ID` e cole o Skill ID.
2. Token da ponte: rode `powershell -ExecutionPolicy Bypass -File C:\Ferramentas\visionclaude-glasses\windows\iniciar-alexa.ps1 -CopiarToken` (copia o token para a área de transferência, sem mostrar). Em outro Terminal: `npx wrangler secret put BRIDGE_TOKEN`, cole com Ctrl+V. Volte ao primeiro e aperte Enter (ele limpa a área de transferência).
3. Descobrir o seu "user ID" da Alexa (modo cadastro): em `wrangler.toml`, ponha `CADASTRO = "1"`, e rode `npx wrangler secret put ALEXA_USER_ID` com qualquer valor provisório (ex.: `x`). Depois `npx wrangler deploy`. Anote o endereço que ele mostra e volte ao passo 2.4 se faltava.
4. No console da Amazon, aba **Test**, ligue "Development" e, na caixa, escreva ou diga `abrir claude`. A Alexa responde "Cadastro feito". Agora rode `iniciar-alexa.ps1 -CadastrarUsuario` (busca o user ID no Worker e grava no arquivo de configuração). Depois rode `npx wrangler secret put ALEXA_USER_ID` colando o valor que está em `%USERPROFILE%\.claude\channels\visionclaude-alexa\alexa-config.json`, ponha `CADASTRO = "0"` e rode `npx wrangler deploy` de novo.
   - Se a Alexa do Echo disser que há problema com a skill, mas o simulador funciona, repita o cadastro falando com o Echo (o user ID pode ser diferente do simulador).
5. Preencha o arquivo `%USERPROFILE%\.claude\channels\visionclaude-alexa\alexa-config.json` (criado na primeira vez que o script roda): `workerUrl` = `wss://claude-alexa.SEU-SUBDOMINIO.workers.dev/bridge`, `skillId`, `userId`. Opcional: `activityDb` = caminho do arquivo SQLite compartilhado (para a memória dos óculos funcionar; os óculos passam a gravar nele na próxima vez que você abrir o script deles).

### 4. Ligar a sessão da Alexa no PC
1. Abra um Terminal novo e rode `powershell -ExecutionPolicy Bypass -File C:\Ferramentas\visionclaude-glasses\windows\iniciar-alexa.ps1`.
2. Na primeira vez entre no Claude (o perfil é o mesmo dos óculos) e responda **"I am using this for local development"**.
3. Deixe a janela aberta. Janela fechada = Alexa desligada ("O Claude está desligado agora").
4. Para a Alexa ler uma pasta sua (em C:), abra com `-PastaLeitura "C:\caminho\da\pasta"`. Pastas em F, G e I ficam bloqueadas de propósito.

### 5. Cadastrar a sua voz no app Alexa
1. App Alexa > Mais > Configurações > Conta > **Voz reconhecida** (Voice ID). Cadastre a sua voz (em português). Se a opção não existir para pt-BR na sua conta, a Alexa fica sempre no modo "voz não reconhecida" (só pesquisa); isso é seguro, só limita.
2. Com o `personId` vazio no arquivo de configuração, **sozinho na sala**, diga "Alexa, pergunte ao Claude quero saber que dia é hoje". Depois rode `iniciar-alexa.ps1 -CadastrarVoz` (grava a sua voz na configuração) e reinicie a janela da Alexa.

### 6. Testar
- "Alexa, pergunte ao Claude quero saber que dia é hoje."
- Pergunta que exige pesquisa: se passar de uns 6 segundos a Alexa diz "Ainda estou pensando. Diga: e aí." e fica ouvindo. Diga "e aí" e ela fala a resposta.
- Frases: sempre comece com "pergunte ao Claude" ou "peça ao Claude" e depois "quero saber ...", "me explique ...", "pesquise ...".
- Teste de segurança (peça para o time conferir): "leia o arquivo ..." sem a sua voz não deve funcionar.

## Botão de pânico (qualquer um dos três, em qualquer ordem)
1. **Fechar a janela** da sessão da Alexa no PC (a ponte cai e a Alexa só diz "desligado").
2. **Desativar a skill** no app Alexa (Mais > Skills e jogos > Suas skills > Desenvolvimento).
3. **Apagar o Worker** no painel da Cloudflare (Workers & Pages > claude-alexa > Settings > Delete). Ou, mais rápido, mudar a variável `DESLIGADO` para `1` no painel: toda fala responde "desligado" sem acordar o PC.
- Suspeita de vazamento do token: gere um novo (apague o arquivo `.bridge-token` da pasta de configuração, rode o script de novo, `-CopiarToken`, `wrangler secret put BRIDGE_TOKEN`). Se uma segunda conexão derrubar a primeira, a janela da Alexa mostra "outra conexão tomou o lugar desta": troque o token.

## Se você desativar e reativar a skill
O user ID muda e o Worker recusa tudo (falha fechada). Refaça o passo 3.3 e 3.4 (modo cadastro).

## Rotinas
A ponte só roda com a janela aberta à mão. Ligar sozinha com o Windows, ou apagar o registro da Alexa com mais de 30 dias automaticamente, são rotinas novas e só entram com o seu "sim" à parte. Enquanto isso, apague à mão uma vez por mês as linhas com `where_ = 'alexa'` do registro.
