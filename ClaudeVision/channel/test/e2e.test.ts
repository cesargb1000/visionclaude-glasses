// Ponta a ponta com o server.ts de verdade: duas origens (oculos/celular por HTTP+WebSocket e Alexa pela ponte)
// ao mesmo tempo, sem cruzar respostas. O "Claude" e um cliente MCP de teste; o Worker e um servidor de mentira.
import { describe, expect, test, beforeAll, afterAll } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { Database } from 'bun:sqlite'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makePki, makeBody, sign, SKILL_ID, USER_ID, PERSON_ID, CERT_URL, type TestPki } from '../../../alexa/shared/test-helpers'

const TOKEN_CH = 'c'.repeat(32)
const TOKEN_BR = 'b'.repeat(64)
let pki: TestPki, dir: string, port: number
let client: Client, transport: StdioClientTransport
const notes: any[] = []
let worker: ReturnType<typeof Bun.serve>, workerSock: any = null
const workerGot: any[] = []
let workerOpens = 0
const wsReplies: any[] = []
let ws: WebSocket
let dbPath: string
const stderr: string[] = []

const until = async (f: () => boolean, ms = 5000) => { const t = Date.now(); while (!f() && Date.now() - t < ms) await Bun.sleep(15); return f() }
async function freePort() { const s = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('') }); const p = s.port; s.stop(true); return p }

beforeAll(async () => {
  pki = await makePki()
  dir = mkdtempSync(join(tmpdir(), 'vc-e2e-'))
  dbPath = join(dir, 'atividade.sqlite')
  port = await freePort()
  worker = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    fetch(req, s) {
      if (req.headers.get('authorization') !== `Bearer ${TOKEN_BR}`) return new Response(null, { status: 401 })
      if (s.upgrade(req)) return
      return new Response(null, { status: 426 })
    },
    websocket: { open(w) { workerSock = w; workerOpens++ }, message(_w, m) { workerGot.push(JSON.parse(String(m))) }, close() { workerSock = null } },
  })
  // memoria dos oculos ja gravada: 1 troca de texto, 1 com foto, 1 de empresa
  const db = new Database(dbPath)
  db.exec(`CREATE TABLE IF NOT EXISTS interactions (id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL NOT NULL, source TEXT NOT NULL, kind TEXT NOT NULL,
    where_ TEXT NOT NULL, heard TEXT, said TEXT, actions TEXT NOT NULL DEFAULT '[]', meta TEXT NOT NULL DEFAULT '{}', run_id TEXT UNIQUE)`)
  const ins = db.query('INSERT INTO interactions (ts,source,kind,where_,heard,said,meta,run_id) VALUES (?,?,?,?,?,?,?,?)')
  const now = Date.now() / 1000
  ins.run(now - 3600, 'you', 'voice', 'Glasses', 'qual a capital da franca', 'Paris', '{"image":false}', 'seed1')
  ins.run(now - 3000, 'you', 'voice', 'Glasses', 'o que e isso', 'uma cadeira vermelha', '{"image":true}', 'seed2')
  ins.run(now - 2000, 'you', 'voice', 'Glasses', 'quanto vendi hoje', 'dez vendas', '{"image":false}', 'seed3')
  db.close()

  writeFileSync(join(dir, 'ca.pem'), pki.caPem); writeFileSync(join(dir, 'chain.pem'), pki.chainPem)
  writeFileSync(join(dir, 'alexa.json'), JSON.stringify({ workerUrl: `ws://127.0.0.1:${worker.port}/bridge`, skillId: SKILL_ID, userId: USER_ID, personId: PERSON_ID }))
  writeFileSync(join(dir, 'bridge-token'), TOKEN_BR)
  writeFileSync(join(dir, 'CLAUDE.md'), '# Sessao Alexa\nEste texto de configuracao nao pode ser lido em voz alta nunca jamais.\n')

  transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--preload', join(import.meta.dir, 'preload-alexa.ts'), join(import.meta.dir, '..', 'server.ts')],
    env: {
      VISIONCLAUDE_PORT: String(port), VISIONCLAUDE_HOST: '127.0.0.1', VISIONCLAUDE_TOKEN: TOKEN_CH, VISIONCLAUDE_NO_BROWSER: '1',
      VISIONCLAUDE_STATE_DIR: join(dir, 'estado'), VISIONCLAUDE_ACTIVITY_DB: dbPath, VISIONCLAUDE_ACTIVITY_WHERE: 'Glasses',
      VISIONCLAUDE_ALEXA_CONFIG: join(dir, 'alexa.json'), VISIONCLAUDE_ALEXA_TOKEN_FILE: join(dir, 'bridge-token'),
      VISIONCLAUDE_ALEXA_CLAUDEMD: join(dir, 'CLAUDE.md'),
      TEST_CA_PEM: join(dir, 'ca.pem'), TEST_CHAIN_PEM: join(dir, 'chain.pem'),
    },
    stderr: 'pipe',
  })
  transport.stderr?.on('data', (d: any) => stderr.push(String(d)))
  client = new Client({ name: 'teste', version: '1' }, { capabilities: {} })
  client.fallbackNotificationHandler = async (n: any) => { if (n.method === 'notifications/claude/channel') notes.push(n.params) }
  await client.connect(transport)
  expect(await until(() => !!workerSock, 8000)).toBe(true)
  ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Authorization: `Bearer ${TOKEN_CH}` } } as any)
  ws.onmessage = e => { const m = JSON.parse(String(e.data)); if (m.type === 'reply') wsReplies.push(m) }
  await until(() => ws.readyState === 1)
}, 30000)

afterAll(async () => {
  try { ws?.close() } catch {}
  try { await client?.close() } catch {}
  worker?.stop(true)
  try { rmSync(dir, { recursive: true, force: true }) } catch {}
})

async function alexaAsk(workerId: string, o: Parameters<typeof makeBody>[0] = {}, sigOf?: string) {
  const body = makeBody(o)
  workerSock.send(JSON.stringify({ t: 'ask', id: workerId, body64: btoa(unescape(encodeURIComponent(body))), certUrl: CERT_URL, sig: sigOf ?? await sign(pki.leafKey, body) }))
}
async function glassesSay(text: string, source = 'iphone') {
  await fetch(`http://127.0.0.1:${port}/message`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN_CH}`, 'content-type': 'application/json' }, body: JSON.stringify({ text, source }) })
}
const noteBy = (pred: (n: any) => boolean) => notes.find(pred)
const reply = (text: string, reply_to?: string) => client.callTool({ name: 'reply', arguments: { text, ...(reply_to ? { reply_to } : {}) } })
const answersFor = (id: string) => workerGot.filter(m => m.t === 'answer' && m.id === id)

describe('duas origens ao mesmo tempo, sem cruzar respostas', () => {
  test('instrucao do servidor menciona a Alexa e o reply_to', () => {
    const ins = client.getInstructions() ?? ''
    expect(ins).toContain('reply_to'); expect(ins).toContain('source="alexa"'); expect(ins).toContain('voice="unknown"')
  })

  test('A: oculos e Alexa juntos, respondidos com reply_to em ordem trocada', async () => {
    await glassesSay('pergunta dos oculos A')
    await alexaAsk('wA', { text: 'pergunta da alexa A' })
    expect(await until(() => notes.length >= 2)).toBe(true)
    const g = noteBy(n => n.content.includes('pergunta dos oculos A')), a = noteBy(n => n.content.includes('pergunta da alexa A'))
    expect(g.meta.source).toBe('iphone'); expect(a.meta.source).toBe('alexa')
    expect(a.meta.voice).toBe('recognized'); expect(g.meta.voice).toBeUndefined()
    expect(a.content).toContain('[voz reconhecida do César]')
    // memoria: so a troca de texto de assunto comum
    expect(a.content).toContain('capital da franca')
    expect(a.content).not.toContain('cadeira vermelha'); expect(a.content).not.toContain('vendi')

    await reply('resposta ALEXA A', a.meta.message_id)
    await reply('resposta OCULOS A', g.meta.message_id)
    expect(await until(() => answersFor('wA').length === 1 && wsReplies.length === 1)).toBe(true)
    expect(answersFor('wA')[0].text).toBe('resposta ALEXA A')
    expect(wsReplies[0].text).toBe('resposta OCULOS A')
    // nada cruzou
    expect(wsReplies.some(r => r.text.includes('ALEXA'))).toBe(false)
    expect(workerGot.some(m => m.t === 'answer' && m.text.includes('OCULOS'))).toBe(false)
  })

  test('B: sem reply_to, cada resposta vai para a mais antiga pendente (FIFO)', async () => {
    const before = notes.length, wsBefore = wsReplies.length
    await glassesSay('pergunta dos oculos B')
    await until(() => notes.length === before + 1)
    await alexaAsk('wB', { text: 'pergunta da alexa B' })
    await until(() => notes.length === before + 2)
    await reply('primeira resposta B'); await reply('segunda resposta B')
    expect(await until(() => answersFor('wB').length === 1 && wsReplies.length === wsBefore + 1)).toBe(true)
    expect(wsReplies.at(-1).text).toBe('primeira resposta B')
    expect(answersFor('wB')[0].text).toBe('segunda resposta B')
  })

  test('C: voz nao reconhecida (outra pessoa ou sem personId): o Claude NAO recebe nada, o Worker recebe a frase fixa', async () => {
    const before = notes.length
    await alexaAsk('wC', { text: 'pergunta C', person: 'amzn1.ask.person.OUTRO' })
    await alexaAsk('wC2', { text: 'pergunta C2', person: null })
    expect(await until(() => answersFor('wC').length === 1 && answersFor('wC2').length === 1)).toBe(true)
    await Bun.sleep(150)
    expect(notes.length).toBe(before)   // nenhuma notificacao chegou ao Claude
    expect(answersFor('wC')[0].text).toBe('Não reconheci a sua voz. Cadastre a sua voz no app Alexa.')
    expect(answersFor('wC2')[0].text).toBe('Não reconheci a sua voz. Cadastre a sua voz no app Alexa.')
  })

  test('D: resposta da Alexa com caminho, token ou o texto do CLAUDE.md e trocada por "nao posso"', async () => {
    const cases: Array<[string, string]> = [
      ['pergunta D1', 'abra C:\\Users\\cesar\\.claude\\x'],
      ['pergunta D2', 'o token e sk-ant-api03-aaaaaaaaaaaaaaaaaaaaaaaa'],
      ['pergunta D3', 'Este texto de configuracao nao pode ser lido em voz alta nunca jamais.'],
    ]
    for (const [i, [q, ans]] of cases.entries()) {
      const before = notes.length
      await alexaAsk(`wD${i}`, { text: q }); await until(() => notes.length === before + 1)
      await reply(ans, notes.at(-1).meta.message_id)
      expect(await until(() => answersFor(`wD${i}`).length === 1)).toBe(true)
      expect(answersFor(`wD${i}`)[0].text).toBe('Não posso dizer isso.')
    }
  })

  test('E: pedido forjado (assinatura, skill, hora) e recusado e nao chega ao Claude', async () => {
    const before = notes.length
    await alexaAsk('wE1', { text: 'forjada' }, await sign(pki.leafKey, 'outro'))
    await alexaAsk('wE2', { text: 'skill errada', skill: 'amzn1.ask.skill.x' })
    await alexaAsk('wE3', { text: 'hora velha', ts: Date.now() - 300_000 })
    expect(await until(() => workerGot.filter(m => m.t === 'refused').length >= 3)).toBe(true)
    await Bun.sleep(100)
    expect(notes.length).toBe(before)
  })

  test('F: celular/oculos nao conseguem se passar pela Alexa (source "alexa" vira iphone)', async () => {
    const before = notes.length
    await glassesSay('tentando me passar pela alexa', 'alexa')
    expect(await until(() => notes.length === before + 1)).toBe(true)
    expect(notes.at(-1).meta.source).toBe('iphone')
    expect(notes.at(-1).meta.voice).toBeUndefined()
    await reply('ok', notes.at(-1).meta.message_id)
  })

  test('G: registro no SQLite: where_ por origem, tempo de resposta, sem misturar', async () => {
    await Bun.sleep(100)
    const db = new Database(dbPath, { readonly: true })
    const rows = db.query("SELECT where_, heard, said, meta FROM interactions WHERE run_id NOT LIKE 'seed%'").all() as any[]
    db.close()
    const alexaRows = rows.filter(r => r.where_ === 'alexa'), glassRows = rows.filter(r => r.where_ === 'Glasses')
    expect(alexaRows.length).toBeGreaterThanOrEqual(5)
    expect(glassRows.length).toBeGreaterThanOrEqual(3)
    // a pergunta registrada e so a fala (sem a marca nem a memoria)
    const rA = alexaRows.find(r => r.heard === 'pergunta da alexa A')!
    expect(rA.said).toBe('resposta ALEXA A')
    expect(JSON.parse(rA.meta).response_ms).toBeGreaterThanOrEqual(0)
    const rG = glassRows.find(r => r.heard === 'pergunta dos oculos A')!
    expect(rG.said).toBe('resposta OCULOS A')
    expect(JSON.parse(rG.meta).response_ms).toBeGreaterThanOrEqual(0)
    // nenhuma linha da Alexa tem texto dos oculos e vice-versa
    expect(alexaRows.some(r => String(r.heard).includes('oculos'))).toBe(false)
    expect(glassRows.some(r => String(r.heard).includes('alexa B'))).toBe(false)
  })

  test('H: o servidor so escuta em 127.0.0.1 e o log do PC nao tem o texto das perguntas da Alexa', async () => {
    const r = await fetch(`http://127.0.0.1:${port}/health`)
    expect((await r.json() as any).status).toBe('ok')
    const log = stderr.join('')
    expect(log).toContain('ponte conectada')
    expect(log).not.toContain('pergunta da alexa')
    expect(log).not.toContain('resposta ALEXA')
  })

  test('I: a ponte reconecta quando o Worker derruba a conexao', async () => {
    const opens = workerOpens
    workerSock.close()
    expect(await until(() => workerOpens > opens && !!workerSock, 8000)).toBe(true)
  })
})
