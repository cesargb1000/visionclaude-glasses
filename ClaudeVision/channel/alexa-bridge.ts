// Ponte de saida do PC para o Worker da Alexa (OS-154f). Nenhuma porta nova: so abre um WebSocket TLS para fora.
// Confere DE NOVO assinatura, hora, skill e user (nao confia so no Worker), manda so o texto da fala ao Claude
// e filtra a resposta antes de devolver. Nunca registra o texto de pergunta nem de resposta.
import { verifyAlexaRequest, b64ToBytes, type CertCache, type VerifyOpts } from '../../alexa/shared/alexa-verify'
import { cleanSpoken, filterOutput, MARCA_CESAR, MARCA_DESCONHECIDA } from './alexa-support'
import { isQuestionIntent, questionText } from '../../alexa/shared/intents'

export const VOZ_NAO_RECONHECIDA = 'Não reconheci a sua voz. Repita a pergunta.' // a sessao fica aberta: basta repetir, sem dizer o nome

export type BridgeCfg = { workerUrl: string; skillId: string; userId: string; personId: string }
export type BridgeDeps = {
  cfg: BridgeCfg
  token: string
  // Entrega a mensagem a sessao (deliver do server.ts). voice diz se a voz foi reconhecida.
  onAsk: (a: { messageId: string; content: string; voice: 'recognized' | 'unknown' }) => void
  memory: () => string[]
  log: (s: string) => void
  // Modo de cadastro da voz: so chamado quando a configuracao ainda NAO tem personId (ver iniciar-alexa.ps1 -CadastrarVoz).
  onPersonSeen?: (personId: string) => void
  claudeMd?: string
  now?: () => number
  fetchPem?: VerifyOpts['fetchPem']
  rootCheck?: VerifyOpts['rootCheck']
  WS?: any
  backoffMs?: number      // base do reconecta (padrao 1000)
  maxBackoffMs?: number   // padrao 30000
  pingMs?: number         // padrao 25000
}

export class AlexaBridge {
  private ws: any = null
  private stopped = false
  private attempt = 0
  private timer: any = null
  private pinger: any = null
  private lastPong = 0
  private byMessage = new Map<string, { workerId: string; at: number }>()
  private seen = new Map<string, number>()
  private cache: CertCache = new Map()
  private n = 0
  connected = false

  constructor(private d: BridgeDeps) {}
  private now() { return this.d.now ? this.d.now() : Date.now() }

  start() {
    this.stopped = false
    this.open()
  }
  stop() {
    this.stopped = true
    clearTimeout(this.timer); clearInterval(this.pinger)
    try { this.ws?.close() } catch {}
    this.connected = false
  }

  private open() {
    if (this.stopped) return
    const WS = this.d.WS ?? WebSocket
    let ws: any
    try {
      ws = new WS(this.d.cfg.workerUrl, { headers: { Authorization: `Bearer ${this.d.token}` } })
    } catch (e) { this.d.log(`alexa: nao abriu a conexao (${e instanceof Error ? e.message : 'erro'})`); this.retry(); return }
    this.ws = ws
    ws.onopen = () => {
      this.attempt = 0; this.connected = true; this.lastPong = this.now()
      this.d.log('alexa: ponte conectada ao Worker')
      clearInterval(this.pinger)
      this.pinger = setInterval(() => {
        if (this.now() - this.lastPong > 2.5 * (this.d.pingMs ?? 25_000)) { this.d.log('alexa: sem resposta do Worker, reconectando'); try { ws.close() } catch {} return }
        try { ws.send('{"t":"ping"}') } catch {}
      }, this.d.pingMs ?? 25_000)
    }
    ws.onmessage = (ev: any) => { void this.onMessage(typeof ev.data === 'string' ? ev.data : '') }
    ws.onclose = () => {
      if (this.ws !== ws) return
      this.connected = false; clearInterval(this.pinger)
      this.retry()
    }
    ws.onerror = () => { /* o onclose cuida do reconecta */ }
  }

  private retry() {
    if (this.stopped) return
    clearTimeout(this.timer)
    const base = this.d.backoffMs ?? 1000, max = this.d.maxBackoffMs ?? 30_000
    const wait = Math.min(max, base * 2 ** Math.min(this.attempt++, 10))
    this.timer = setTimeout(() => this.open(), wait)
  }

  private send(o: unknown) { try { this.ws?.send(JSON.stringify(o)) } catch {} }

  private async onMessage(raw: string) {
    let m: any
    try { m = JSON.parse(raw) } catch { return }
    if (m?.t === 'pong') { this.lastPong = this.now(); return }
    if (m?.t === 'notice') { this.d.log('alexa: AVISO: outra conexao tomou o lugar desta (possivel token vazado; troque o token)'); return }
    if (m?.t !== 'ask' || typeof m.id !== 'string') return
    const refuse = (reason: string) => { this.d.log(`alexa: pedido recusado (${reason})`); this.send({ t: 'refused', id: m.id, reason }) }

    if (typeof m.body64 !== 'string' || typeof m.certUrl !== 'string' || typeof m.sig !== 'string' || m.body64.length > 100_000) return refuse('formato')
    let raw8: Uint8Array
    try { raw8 = b64ToBytes(m.body64) } catch { return refuse('formato') }
    const t = this.now()
    const v = await verifyAlexaRequest({
      rawBody: raw8, certUrl: m.certUrl, signatureB64: m.sig, now: t,
      skillId: this.d.cfg.skillId, userId: this.d.cfg.userId,
      fetchPem: this.d.fetchPem ?? (async u => { const r = await fetch(u, { redirect: 'error' }); if (!r.ok) throw new Error('cert'); return await r.text() }),
      cache: this.cache, rootCheck: this.d.rootCheck,
    })
    if (!v.ok) return refuse(v.reason)

    const body = v.body
    const reqId = String(body?.request?.requestId ?? '')
    for (const [k, until] of this.seen) if (until <= t) this.seen.delete(k)
    if (!reqId || this.seen.has(reqId)) return refuse('repeticao')
    this.seen.set(reqId, t + 150_000)
    if (body?.request?.type !== 'IntentRequest' || !isQuestionIntent(String(body?.request?.intent?.name ?? ''))) return refuse('intent')
    const text = cleanSpoken(questionText(body))
    if (!text) return refuse('vazio')

    const person = body?.context?.System?.person?.personId
    const recognized = !!this.d.cfg.personId && typeof person === 'string' && person === this.d.cfg.personId
    if (!this.d.cfg.personId && typeof person === 'string' && person) { try { this.d.onPersonSeen?.(person) } catch {} }
    if (!recognized) {
      // Trava real (opcao A do 42): voz nao reconhecida NAO chega ao Claude. Resposta fixa, direto ao Worker.
      this.d.log('alexa: voz nao reconhecida, resposta fixa (o Claude nao foi chamado)')
      this.send({ t: 'answer', id: m.id, text: VOZ_NAO_RECONHECIDA })
      return
    }
    const messageId = `alexa-${t}-${++this.n}`
    this.byMessage.set(messageId, { workerId: m.id, at: t })
    for (const [k, v2] of this.byMessage) if (t - v2.at > 600_000) this.byMessage.delete(k)

    const mem = recognized ? this.d.memory() : []
    const content = recognized
      ? [MARCA_CESAR,
         ...(mem.length ? ['Contexto dos óculos (últimas 24 h; só use se ele perguntar diretamente):', ...mem] : []),
         `Pergunta: ${text}`].join('\n')
      : [MARCA_DESCONHECIDA, `Pergunta: ${text}`].join('\n')
    this.d.log(`alexa: pergunta recebida (${text.length} caracteres, voz ${recognized ? 'reconhecida' : 'nao reconhecida'})`)
    this.d.onAsk({ messageId, content, voice: recognized ? 'recognized' : 'unknown' })
  }

  // O Claude respondeu: filtra e devolve ao Worker.
  reply(messageId: string, text: string) {
    const e = this.byMessage.get(messageId)
    if (!e) return false
    this.send({ t: 'answer', id: e.workerId, text: filterOutput(text, this.d.claudeMd ?? '') })
    return true
  }
  has(messageId: string) { return this.byMessage.has(messageId) }
}

// Ancora de confianca: o ultimo certificado da cadeia tem de ser (ou ter sido emitido por) uma raiz do sistema.
export async function makeRootCheck(extraRootsPem: string[] = []): Promise<(der: Uint8Array) => Promise<boolean>> {
  const { X509Certificate } = await import('node:crypto')
  const tlsMod = await import('node:tls')
  const tls: any = (tlsMod as any).default ?? tlsMod
  const roots: any[] = []
  for (const p of [...(tls.rootCertificates ?? []), ...extraRootsPem]) { try { roots.push(new X509Certificate(p)) } catch {} }
  return async der => {
    const last = new X509Certificate(Buffer.from(der))
    return roots.some(r => last.fingerprint256 === r.fingerprint256 || (last.checkIssued(r) && last.verify(r.publicKey)))
  }
}
