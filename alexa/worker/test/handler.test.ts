import { describe, expect, test, beforeAll } from 'bun:test'
import { handleAlexa, tokenOk, type Env } from '../src/handler'
import { BrokerCore, FALAS, type AskIn, type Bridge } from '../src/broker'
import { makePki, makeBody, sign, SKILL_ID, USER_ID, CERT_URL, type TestPki } from '../../shared/test-helpers'

let pki: TestPki
beforeAll(async () => { pki = await makePki() })

const env: Env = { ALEXA_SKILL_ID: SKILL_ID, ALEXA_USER_ID: USER_ID, BRIDGE_TOKEN: 'a'.repeat(64), BROKER: null }

// "PC" de mentira: guarda o que o Worker mandou e responde quando o teste quiser.
function fakeBridge() {
  const sent: any[] = []
  let closed: [number, string] | null = null
  const b: Bridge = { send: s => sent.push(JSON.parse(s)), close: (c, r) => { closed = [c, r] } }
  return { b, sent, get closed() { return closed } }
}

function mk(waitMs = 80, maxPerHour = 60) {
  const core = new BrokerCore({ now: () => Date.now(), waitMs, maxPerHour, readyTtlMs: 600_000, seenTtlMs: 150_000, maxAnswerChars: 1500 })
  const rejects: string[] = []
  const asked: AskIn[] = []
  const deps = {
    now: () => Date.now(),
    fetchPem: async () => pki.chainPem,
    cache: new Map(),
    ask: async (a: AskIn) => { asked.push(a); return core.handle(a) },
    onReject: (r: string) => rejects.push(r),
  }
  return { core, rejects, asked, deps }
}

async function post(deps: any, body: string, over: { headers?: Record<string, string>; method?: string; path?: string; sig?: string } = {}, e = env) {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    signaturecertchainurl: CERT_URL,
    'signature-256': over.sig ?? await sign(pki.leafKey, body),
    ...over.headers,
  }
  const req = new Request(`https://w.example${over.path ?? '/alexa'}`, { method: over.method ?? 'POST', headers, body: (over.method ?? 'POST') === 'POST' ? body : undefined })
  return handleAlexa(req, e, deps)
}
const speech = async (r: Response) => ((await r.json()) as any).response.outputSpeech.text as string

describe('porta de entrada', () => {
  test('GET -> 405, caminho errado -> 404, tipo errado -> 400, corpo grande -> 400, corpo vazio -> 400', async () => {
    const { deps } = mk()
    expect((await post(deps, makeBody(), { method: 'GET' })).status).toBe(405)
    expect((await post(deps, makeBody(), { path: '/outro' })).status).toBe(404)
    expect((await post(deps, makeBody(), { headers: { 'content-type': 'text/plain' } })).status).toBe(400)
    expect((await post(deps, 'x'.repeat(70_000))).status).toBe(400)
    expect((await post(deps, '')).status).toBe(400)
  })
  test('assinatura invalida -> 400 com corpo vazio e o PC nao e acordado', async () => {
    const { deps, asked, rejects } = mk()
    const r = await post(deps, makeBody(), { sig: await sign(pki.leafKey, 'outro') })
    expect(r.status).toBe(400); expect(await r.text()).toBe('')
    expect(asked.length).toBe(0); expect(rejects).toEqual(['assinatura'])
  })
  test('hora velha, skill errada, user errado -> 400', async () => {
    const { deps, asked, rejects } = mk()
    expect((await post(deps, makeBody({ ts: Date.now() - 200_000 }))).status).toBe(400)
    expect((await post(deps, makeBody({ skill: 'amzn1.ask.skill.x' }))).status).toBe(400)
    expect((await post(deps, makeBody({ user: 'amzn1.ask.account.x' }))).status).toBe(400)
    expect(rejects).toEqual(['hora', 'skill', 'user']); expect(asked.length).toBe(0)
  })
  test('sem skill/user configurados no Worker: fecha tudo', async () => {
    const { deps } = mk()
    const r = await post(deps, makeBody(), {}, { ...env, ALEXA_SKILL_ID: '' })
    expect(r.status).toBe(400)
  })
  test('URL de certificado ruim -> 400', async () => {
    const { deps } = mk()
    const r = await post(deps, makeBody(), { headers: { signaturecertchainurl: 'http://s3.amazonaws.com/echo.api/x.pem' } })
    expect(r.status).toBe(400)
  })
})

describe('conversa', () => {
  test('LaunchRequest, Stop, Help nao acordam o PC', async () => {
    const { deps, asked } = mk()
    expect(await speech(await post(deps, makeBody({ type: 'LaunchRequest' })))).toContain('Pode perguntar')
    expect(await speech(await post(deps, makeBody({ intent: 'AMAZON.StopIntent' })))).toBe('Até logo.')
    expect(await speech(await post(deps, makeBody({ intent: 'AMAZON.HelpIntent' })))).toContain('fazer a pergunta')
    expect(asked.length).toBe(0)
  })
  test('SessionEndedRequest -> 200', async () => {
    const { deps } = mk()
    expect((await post(deps, makeBody({ type: 'SessionEndedRequest' }))).status).toBe(200)
  })
  test('PC desligado: fala fixa e nao guarda a pergunta', async () => {
    const { deps } = mk()
    expect(await speech(await post(deps, makeBody()))).toBe(FALAS.desligado)
  })
  test('PC ligado responde a tempo', async () => {
    const { deps, core } = mk(1000)
    const f = fakeBridge(); core.attach(f.b)
    const p = post(deps, makeBody({ text: 'quanto e dois mais dois' }))
    await Bun.sleep(30)
    expect(f.sent[0].t).toBe('ask')
    expect(typeof f.sent[0].body64).toBe('string')
    core.onMessage(f.b, JSON.stringify({ t: 'answer', id: f.sent[0].id, text: 'Quatro.' }))
    const r = await p
    const j = (await r.json()) as any
    expect(j.response.outputSpeech.text).toBe('Quatro.')
    expect(j.response.shouldEndSession).toBe(false) // sessao fica aberta para emendar outra pergunta
  })
  test('demora: "ainda estou pensando" com sessao aberta; depois "e ai" fala a resposta', async () => {
    const { deps, core } = mk(60)
    const f = fakeBridge(); core.attach(f.b)
    const r1 = await post(deps, makeBody({ text: 'pesquisa longa' }))
    const j1 = (await r1.json()) as any
    expect(j1.response.outputSpeech.text).toBe(FALAS.pensando)
    expect(j1.response.shouldEndSession).toBe(false)
    expect(j1.response.reprompt.outputSpeech.text).toBeTruthy()
    // a resposta chega depois do prazo
    core.onMessage(f.b, JSON.stringify({ t: 'answer', id: f.sent[0].id, text: 'Resposta atrasada.' }))
    const r2 = await post(deps, makeBody({ intent: 'ContinuarIntent' }))
    expect(await speech(r2)).toBe('Resposta atrasada.')
    // e apagada ao ser falada
    expect(await speech(await post(deps, makeBody({ intent: 'ContinuarIntent' })))).toBe(FALAS.nadaPendente)
  })
  test('"e ai" antes da resposta espera mais um pouco', async () => {
    const { deps, core } = mk(120)
    const f = fakeBridge(); core.attach(f.b)
    await post(deps, makeBody({ text: 'x' }))
    const p = post(deps, makeBody({ intent: 'ContinuarIntent' }))
    await Bun.sleep(30)
    core.onMessage(f.b, JSON.stringify({ t: 'answer', id: f.sent[0].id, text: 'Chegou.' }))
    expect(await speech(await p)).toBe('Chegou.')
  })
  test('resposta antiga nao vaza para a pergunta nova', async () => {
    const { deps, core } = mk(50)
    const f = fakeBridge(); core.attach(f.b)
    await post(deps, makeBody({ text: 'primeira' }))
    const id1 = f.sent[0].id
    const p = post(deps, makeBody({ text: 'segunda' }))
    await Bun.sleep(20)
    core.onMessage(f.b, JSON.stringify({ t: 'answer', id: id1, text: 'resposta da primeira' })) // atrasada
    core.onMessage(f.b, JSON.stringify({ t: 'answer', id: f.sent[1].id, text: 'resposta da segunda' }))
    expect(await speech(await p)).toBe('resposta da segunda')
  })
  test('PC recusa (assinatura nao confere la): fala "nao consegui validar"', async () => {
    const { deps, core } = mk(1000)
    const f = fakeBridge(); core.attach(f.b)
    const p = post(deps, makeBody())
    await Bun.sleep(20)
    core.onMessage(f.b, JSON.stringify({ t: 'refused', id: f.sent[0].id, reason: 'assinatura' }))
    expect(await speech(await p)).toBe(FALAS.recusado)
  })
  test('PC cai durante a espera', async () => {
    const { deps, core } = mk(1000)
    const f = fakeBridge(); core.attach(f.b)
    const p = post(deps, makeBody())
    await Bun.sleep(20)
    core.detach(f.b)
    expect(await speech(await p)).toBe(FALAS.desligado)
  })
  test('resposta de ponte substituida e ignorada', async () => {
    const { deps, core } = mk(40)
    const a = fakeBridge(); core.attach(a.b)
    const b = fakeBridge(); core.attach(b.b)
    expect(a.closed?.[0]).toBe(4000); expect(core.replaced).toBe(1)
    expect(a.sent[0]).toEqual({ t: 'notice', msg: 'substituida' })
    const p = post(deps, makeBody())
    await Bun.sleep(10)
    core.onMessage(a.b, JSON.stringify({ t: 'answer', id: b.sent[0].id, text: 'da ponte velha' }))
    expect(await speech(await p)).toBe(FALAS.pensando)
  })
})

describe('repeticao e limite', () => {
  test('mesmo requestId duas vezes: o segundo e recusado (400)', async () => {
    const { deps, core } = mk(30)
    const f = fakeBridge(); core.attach(f.b)
    const body = makeBody({ requestId: 'amzn1.echo-api.request.fixo' })
    expect((await post(deps, body)).status).toBe(200)
    expect((await post(deps, body)).status).toBe(400)
    expect(f.sent.length).toBe(1) // o PC so foi acordado uma vez
  })
  test('60 por hora: o 61o responde "agora nao" e nao acorda o PC', async () => {
    const { deps, core } = mk(5, 60)
    const f = fakeBridge(); core.attach(f.b)
    for (let i = 0; i < 60; i++) await post(deps, makeBody())
    expect(f.sent.length).toBe(60)
    expect(await speech(await post(deps, makeBody()))).toBe(FALAS.limite)
    expect(f.sent.length).toBe(60)
  })
  test('painel de panico DESLIGADO=1', async () => {
    const { deps, core, asked } = mk(30)
    const f = fakeBridge(); core.attach(f.b)
    expect(await speech(await post(deps, makeBody(), {}, { ...env, DESLIGADO: '1' }))).toBe(FALAS.desligado)
    expect(asked.length).toBe(0)
  })
  test('resposta longa e cortada em 1500 caracteres', async () => {
    const { deps, core } = mk(1000)
    const f = fakeBridge(); core.attach(f.b)
    const p = post(deps, makeBody()); await Bun.sleep(20)
    core.onMessage(f.b, JSON.stringify({ t: 'answer', id: f.sent[0].id, text: 'a'.repeat(5000) }))
    expect((await speech(await p)).length).toBe(1500)
  })
})

describe('modo de cadastro do user ID (CADASTRO=1)', () => {
  test('assinatura e skill ainda valem; user ID e guardado, o Claude nao e acordado', async () => {
    const { deps, asked, rejects } = mk()
    const seen: string[] = []
    const d = { ...deps, noteUser: async (u: string) => { seen.push(u) } }
    const e = { ...env, ALEXA_USER_ID: '', CADASTRO: '1' }
    const r = await post(d, makeBody({ user: 'amzn1.ask.account.DESCOBERTO' }), {}, e)
    expect(await speech(r)).toContain('Cadastro feito')
    expect(seen).toEqual(['amzn1.ask.account.DESCOBERTO']); expect(asked.length).toBe(0)
    // skill errada continua sendo recusada
    expect((await post(d, makeBody({ skill: 'amzn1.ask.skill.x' }), {}, e)).status).toBe(400)
    // assinatura ruim continua sendo recusada
    expect((await post(d, makeBody(), { sig: await sign(pki.leafKey, 'x') }, e)).status).toBe(400)
    expect(rejects).toEqual(['skill', 'assinatura'])
  })
  test('com CADASTRO=0 o user ID errado e recusado', async () => {
    const { deps } = mk()
    expect((await post(deps, makeBody({ user: 'amzn1.ask.account.OUTRO' }), {}, { ...env, CADASTRO: '0' })).status).toBe(400)
  })
})

describe('token da ponte', () => {
  const e = { BRIDGE_TOKEN: 'a'.repeat(64), BRIDGE_TOKEN_NEXT: 'b'.repeat(64) }
  test('aceita o atual e o proximo; recusa o resto', () => {
    expect(tokenOk('Bearer ' + 'a'.repeat(64), e)).toBe(true)
    expect(tokenOk('Bearer ' + 'b'.repeat(64), e)).toBe(true)
    expect(tokenOk('Bearer ' + 'c'.repeat(64), e)).toBe(false)
    expect(tokenOk('Bearer ' + 'a'.repeat(63), e)).toBe(false)
    expect(tokenOk('Bearer ' + 'a'.repeat(65), e)).toBe(false)
    expect(tokenOk('a'.repeat(64), e)).toBe(false)
    expect(tokenOk(null, e)).toBe(false)
    expect(tokenOk('Bearer ', e)).toBe(false)
  })
  test('Worker sem token configurado nunca aceita', () => {
    expect(tokenOk('Bearer ', { BRIDGE_TOKEN: '' })).toBe(false)
    expect(tokenOk('Bearer x', { BRIDGE_TOKEN: '' })).toBe(false)
  })
})
