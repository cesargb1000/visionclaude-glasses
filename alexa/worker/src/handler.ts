// Porta de entrada da Alexa: valida tudo e so depois acorda o Durable Object. Falha fechada (400, corpo vazio).
// Sem console.log, sem texto de pergunta em lugar nenhum.
import { verifyAlexaRequest, type CertCache, type Reason } from '../../shared/alexa-verify'
import { FALAS, type AskIn, type AskOut } from './broker'
import { isQuestionIntent, questionText } from '../../shared/intents'

export type Env = {
  ALEXA_SKILL_ID: string
  ALEXA_USER_ID: string
  BRIDGE_TOKEN: string
  BRIDGE_TOKEN_NEXT?: string
  DESLIGADO?: string
  CADASTRO?: string   // "1" so durante o cadastro do user ID (veja o LEIA-ME-ALEXA.md); depois volta para "0"
  BROKER: any
}
export type Deps = {
  now: () => number
  fetchPem: (url: string) => Promise<string>
  cache: CertCache
  ask: (a: AskIn) => Promise<AskOut>
  noteUser?: (userId: string) => Promise<void>   // modo de cadastro: guarda o ultimo user ID (so em memoria)
  onReject?: (reason: string) => void   // so para teste; nao grava nada
}

const MAX_BODY = 64 * 1024
const bad = () => new Response(null, { status: 400 })

function speechResponse(speech: string, end: boolean, reprompt?: string): Response {
  return Response.json({
    version: '1.0',
    response: {
      outputSpeech: { type: 'PlainText', text: speech },
      ...(reprompt ? { reprompt: { outputSpeech: { type: 'PlainText', text: reprompt } } } : {}),
      shouldEndSession: end,
    },
  })
}

function b64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

export async function handleAlexa(req: Request, env: Env, d: Deps): Promise<Response> {
  const url = new URL(req.url)
  if (url.pathname !== '/alexa') return new Response(null, { status: 404 })
  if (req.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'POST' } })
  const ct = (req.headers.get('content-type') ?? '').toLowerCase()
  if (!ct.startsWith('application/json')) { d.onReject?.('tipo'); return bad() }
  const declared = Number(req.headers.get('content-length') ?? '0')
  if (declared > MAX_BODY) { d.onReject?.('tamanho'); return bad() }
  const raw = new Uint8Array(await req.arrayBuffer())
  if (raw.length === 0 || raw.length > MAX_BODY) { d.onReject?.('tamanho'); return bad() }
  const cadastro = env.CADASTRO === '1'
  // sem configuracao: fecha (no cadastro so o skill ID e necessario)
  if (!env.ALEXA_SKILL_ID || (!cadastro && !env.ALEXA_USER_ID)) { d.onReject?.('config'); return bad() }

  const certUrl = req.headers.get('signaturecertchainurl')
  const sig = req.headers.get('signature-256')
  const v = await verifyAlexaRequest({
    rawBody: raw, certUrl, signatureB64: sig, now: d.now(),
    skillId: env.ALEXA_SKILL_ID, userId: env.ALEXA_USER_ID ?? '', fetchPem: d.fetchPem, cache: d.cache,
    skipUser: cadastro,
  })
  if (!v.ok) { d.onReject?.(v.reason satisfies Reason); return bad() }

  if (cadastro) {
    // Modo de cadastro: assinatura e skill ID ja conferidos; guarda o user ID para o PC buscar e NAO acorda o Claude.
    const uid = String(v.body?.context?.System?.user?.userId ?? v.body?.session?.user?.userId ?? '')
    if (uid && d.noteUser) await d.noteUser(uid)
    return speechResponse('Cadastro feito. Agora desligue o modo de cadastro.', true)
  }

  const body = v.body
  const type = body?.request?.type
  const requestId = String(body?.request?.requestId ?? '')
  if (type === 'SessionEndedRequest') return Response.json({ version: '1.0', response: {} })

  // Botao de panico no painel da Cloudflare: variavel DESLIGADO = 1 (a Alexa so ouve "desligado").
  if (env.DESLIGADO === '1') return speechResponse(FALAS.desligado, true)

  if (type === 'LaunchRequest') {
    return speechResponse('Pode perguntar. Diga: quero saber, e a sua pergunta.', false, 'Diga: quero saber, e a sua pergunta.')
  }
  if (type !== 'IntentRequest') return bad()

  const name = String(body?.request?.intent?.name ?? '')
  if (isQuestionIntent(name)) {
    const q = questionText(body)
    if (!q) return speechResponse(FALAS.semPergunta, false, 'Qual é a sua pergunta?')
    const out = await d.ask({ requestId, kind: 'ask', body64: b64(raw), certUrl: certUrl!, sig: sig! })
    return out.status === 'replay' ? bad() : speechResponse(out.speech, out.end, out.reprompt)
  }
  switch (name) {
    case 'AMAZON.StopIntent':
    case 'AMAZON.CancelIntent':
      return speechResponse('Até logo.', true)
    case 'AMAZON.HelpIntent':
      return speechResponse('Diga: quero saber, e a sua pergunta. Se eu demorar, diga: e aí.', false, 'Qual é a sua pergunta?')
    case 'AMAZON.FallbackIntent':
    case 'AMAZON.NavigateHomeIntent':
      return speechResponse('Não entendi. Diga: quero saber, e a sua pergunta.', false, 'Qual é a sua pergunta?')
    case 'ContinuarIntent': {
      const out = await d.ask({ requestId, kind: 'continue' })
      return out.status === 'replay' ? bad() : speechResponse(out.speech, out.end, out.reprompt)
    }
    default:
      return speechResponse('Não entendi. Diga: quero saber, e a sua pergunta.', false, 'Qual é a sua pergunta?')
  }
}

// Comparacao em tempo constante do token da ponte (cabecalho Authorization: Bearer <token>).
export function tokenOk(header: string | null, env: Pick<Env, 'BRIDGE_TOKEN' | 'BRIDGE_TOKEN_NEXT'>): boolean {
  if (!header || !header.startsWith('Bearer ')) return false
  const got = header.slice(7)
  let ok = false
  for (const t of [env.BRIDGE_TOKEN, env.BRIDGE_TOKEN_NEXT]) {
    if (!t || t.length < 32) continue
    let d = got.length ^ t.length
    const n = Math.max(got.length, t.length)
    for (let i = 0; i < n; i++) d |= (got.charCodeAt(i) || 0) ^ (t.charCodeAt(i) || 0)
    if (d === 0) ok = true
  }
  return ok
}
