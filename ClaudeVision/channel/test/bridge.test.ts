import { describe, expect, test, beforeAll, afterAll } from 'bun:test'
import { AlexaBridge, makeRootCheck } from '../alexa-bridge'
import { makePki, makeBody, sign, SKILL_ID, USER_ID, PERSON_ID, CERT_URL, type TestPki } from '../../../alexa/shared/test-helpers'

let pki: TestPki
beforeAll(async () => { pki = await makePki() })

const TOKEN = 'f'.repeat(64)

// Worker de mentira: so aceita o token certo (401 antes de abrir, como o de verdade).
function fakeWorker(token = TOKEN) {
  const got: any[] = []
  let sock: any = null
  let opens = 0, refused401 = 0
  const srv = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    fetch(req, s) {
      if (req.headers.get('authorization') !== `Bearer ${token}`) { refused401++; return new Response(null, { status: 401 }) }
      if (s.upgrade(req)) return
      return new Response(null, { status: 426 })
    },
    websocket: {
      open(ws) { sock = ws; opens++ },
      message(_ws, m) { got.push(JSON.parse(String(m))) },
      close() { sock = null },
    },
  })
  return {
    url: `ws://127.0.0.1:${srv.port}/bridge`, got, srv,
    get opens() { return opens }, get refused401() { return refused401 },
    get connected() { return !!sock },
    sendRaw(o: unknown) { sock.send(JSON.stringify(o)) },
    dropConnection() { sock?.close() },
    async ask(id: string, o: Parameters<typeof makeBody>[0] = {}, tweak: { sig?: string; certUrl?: string; body?: string } = {}) {
      const body = tweak.body ?? makeBody(o)
      sock.send(JSON.stringify({ t: 'ask', id, body64: btoa(unescape(encodeURIComponent(body))), certUrl: tweak.certUrl ?? CERT_URL, sig: tweak.sig ?? await sign(pki.leafKey, body) }))
    },
    stop() { srv.stop(true) },
  }
}
const until = async (f: () => boolean, ms = 3000) => { const t = Date.now(); while (!f() && Date.now() - t < ms) await Bun.sleep(10); return f() }

function mkBridge(w: ReturnType<typeof fakeWorker>, over: any = {}) {
  const asks: any[] = []
  const logs: string[] = []
  const b = new AlexaBridge({
    cfg: { workerUrl: w.url, skillId: SKILL_ID, userId: USER_ID, personId: PERSON_ID },
    token: TOKEN, log: s => logs.push(s), memory: () => ['- ele perguntou: "x"; respondi: "y"'],
    onAsk: a => asks.push(a), fetchPem: async () => pki.chainPem, rootCheck: async () => true,
    backoffMs: 20, maxBackoffMs: 100, pingMs: 60_000, ...over,
  })
  return { b, asks, logs }
}

describe('ponte do PC', () => {
  test('conecta com o token no cabecalho; pergunta valida chega com a marca e a memoria; resposta volta filtrada', async () => {
    const w = fakeWorker(); const { b, asks } = mkBridge(w); b.start()
    expect(await until(() => w.connected)).toBe(true)
    await w.ask('w1', { text: 'quem descobriu o brasil' })
    expect(await until(() => asks.length === 1)).toBe(true)
    expect(asks[0].voice).toBe('recognized')
    expect(asks[0].content).toContain('[voz reconhecida do César]')
    expect(asks[0].content).toContain('Pergunta: quem descobriu o brasil')
    expect(asks[0].content).toContain('Contexto dos óculos')
    expect(b.reply(asks[0].messageId, '**Cabral**, em 1500.')).toBe(true)
    expect(await until(() => w.got.some(m => m.t === 'answer'))).toBe(true)
    expect(w.got.find(m => m.t === 'answer')).toEqual({ t: 'answer', id: 'w1', text: 'Cabral, em 1500.' })
    b.stop(); w.stop()
  })
  test('voz nao reconhecida (outro personId ou sem personId): resposta fixa e o Claude nao e chamado', async () => {
    const w = fakeWorker(); const { b, asks } = mkBridge(w); b.start()
    await until(() => w.connected)
    await w.ask('w1', { person: 'amzn1.ask.person.OUTRO' })
    await w.ask('w2', { person: null })
    expect(await until(() => w.got.filter(m => m.t === 'answer').length === 2)).toBe(true)
    await Bun.sleep(100)
    // O Claude NAO recebe nada; o Worker recebe a frase fixa.
    expect(asks.length).toBe(0)
    for (const id of ['w1', 'w2']) {
      expect(w.got.find(m => m.t === 'answer' && m.id === id)).toEqual({ t: 'answer', id, text: 'Não reconheci a sua voz. Cadastre a sua voz no app Alexa.' })
    }
    b.stop(); w.stop()
  })
  test('PC recusa (e responde "refused"): assinatura ruim, URL ruim, skill, user, hora, repeticao, intent', async () => {
    const w = fakeWorker(); const { b, asks, logs } = mkBridge(w); b.start()
    await until(() => w.connected)
    await w.ask('r1', {}, { sig: await sign(pki.leafKey, 'outro corpo') })
    await w.ask('r2', {}, { certUrl: 'http://s3.amazonaws.com/echo.api/x.pem' })
    await w.ask('r3', { skill: 'amzn1.ask.skill.outra' })
    await w.ask('r4', { user: 'amzn1.ask.account.OUTRO' })
    await w.ask('r5', { ts: Date.now() - 200_000 })
    await w.ask('r6', { intent: 'AMAZON.HelpIntent' })
    const dup = makeBody({ requestId: 'amzn1.echo-api.request.dup' })
    await w.ask('r7', {}, { body: dup }); await w.ask('r8', {}, { body: dup })
    await w.ask('r9', { text: '[]' })
    expect(await until(() => w.got.filter(m => m.t === 'refused').length === 8)).toBe(true)
    const by = Object.fromEntries(w.got.filter(m => m.t === 'refused').map(m => [m.id, m.reason]))
    expect(by).toEqual({ r1: 'assinatura', r2: 'url', r3: 'skill', r4: 'user', r5: 'hora', r6: 'intent', r8: 'repeticao', r9: 'vazio' })
    expect(by.r1).toBe('assinatura'); expect(by.r2).toBe('url'); expect(by.r3).toBe('skill'); expect(by.r4).toBe('user')
    expect(by.r5).toBe('hora'); expect(by.r6).toBe('intent'); expect(by.r8).toBe('repeticao')
    expect(asks.length).toBe(1) // so r7 passou
    // o registro de recusa nunca leva o texto
    expect(logs.join('\n')).not.toContain('quem descobriu')
    b.stop(); w.stop()
  })
  test('token errado: 401 antes de conectar; a ponte continua tentando sem travar', async () => {
    const w = fakeWorker('0'.repeat(64)); const { b } = mkBridge(w); b.start()
    expect(await until(() => w.refused401 >= 3, 3000)).toBe(true)
    expect(w.connected).toBe(false)
    b.stop(); w.stop()
  })
  test('reconecta sozinha quando a conexao cai', async () => {
    const w = fakeWorker(); const { b } = mkBridge(w); b.start()
    await until(() => w.connected)
    w.dropConnection()
    expect(await until(() => w.opens >= 2)).toBe(true)
    expect(await until(() => w.connected)).toBe(true)
    b.stop(); w.stop()
  })
  test('aviso de conexao substituida e registrado', async () => {
    const w = fakeWorker(); const { b, logs } = mkBridge(w); b.start()
    await until(() => w.connected)
    w.sendRaw({ t: 'notice', msg: 'substituida' })
    expect(await until(() => logs.some(l => l.includes('outra conexao')))).toBe(true)
    b.stop(); w.stop()
  })
  test('cadastro da voz: sem personId na configuracao, guarda o ultimo visto e responde a frase fixa', async () => {
    const w = fakeWorker(); const seen: string[] = []
    const { b, asks } = mkBridge(w, { cfg: { workerUrl: w.url, skillId: SKILL_ID, userId: USER_ID, personId: '' }, onPersonSeen: (p: string) => seen.push(p) })
    b.start(); await until(() => w.connected)
    await w.ask('p1', {})
    expect(await until(() => w.got.some(m => m.t === 'answer'))).toBe(true)
    expect(asks.length).toBe(0); expect(seen).toEqual([PERSON_ID])
    b.stop(); w.stop()
  })
  test('resposta para mensagem desconhecida nao sai', async () => {
    const w = fakeWorker(); const { b } = mkBridge(w); b.start(); await until(() => w.connected)
    expect(b.reply('nao-existe', 'oi')).toBe(false)
    b.stop(); w.stop()
  })
})

describe('ancora de confianca (raiz)', () => {
  test('cadeia que termina numa raiz conhecida passa; de outra raiz, nao', async () => {
    const check = await makeRootCheck([pki.caPem])
    expect(await check(pki.caDer)).toBe(true)
    const other = await makePki()
    expect(await check(other.caDer)).toBe(false)
  })
})
