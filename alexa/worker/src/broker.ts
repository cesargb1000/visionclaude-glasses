// Miolo do "carteiro": estado em memoria do Durable Object (sem Cloudflare aqui, para poder testar).
// Guarda a pergunta so em memoria e so enquanto espera; a resposta atrasada vive no maximo 10 min
// e e apagada ao ser falada. Nada de texto em disco, nada de log.

export const FALAS = {
  desligado: 'O Jarvis está desligado agora.',
  pensando: 'Ainda estou pensando. Diga: e aí.',
  repromptPensando: 'Diga: e aí, para eu falar a resposta.',
  nadaPendente: 'Não tenho nenhuma resposta guardada. Diga: quero saber, e a sua pergunta.',
  recusado: 'Não consegui validar esse pedido.',
  limite: 'Agora não. Muitos pedidos nesta hora.',
  semPergunta: 'Não ouvi a pergunta. Diga: quero saber, e a sua pergunta.',
}

export type Bridge = { send(s: string): void; close(code: number, reason: string): void }
export type AskIn = { requestId: string; kind: 'ask' | 'continue'; body64?: string; certUrl?: string; sig?: string }
export type AskOut =
  | { status: 'replay' }
  | { status: 'ok'; speech: string; end: boolean; reprompt?: string }

type Entry = { id: string; answer?: { text: string; at: number }; resolvers: Array<(a: { text: string } | null) => void> }

export type BrokerOpts = {
  now: () => number
  waitMs: number          // ~6500: sobra margem dentro dos 8 s da Alexa
  maxPerHour: number      // 60
  readyTtlMs: number      // 600000 (10 min)
  seenTtlMs: number       // 150000
  maxAnswerChars: number  // 1500
}
export const DEFAULTS: BrokerOpts = {
  now: () => Date.now(), waitMs: 6500, maxPerHour: 60, readyTtlMs: 600_000, seenTtlMs: 150_000, maxAnswerChars: 1500,
}

export class BrokerCore {
  bridge: Bridge | null = null
  replaced = 0
  private seen = new Map<string, number>()
  private hits: number[] = []
  private latest: Entry | null = null
  constructor(private o: BrokerOpts = DEFAULTS) {}

  attach(b: Bridge) {
    if (this.bridge) {
      // Uma conexao so: a segunda derruba a primeira (sinal de token vazado, o PC antigo avisa na tela).
      this.replaced++
      try { this.bridge.send(JSON.stringify({ t: 'notice', msg: 'substituida' })) } catch {}
      try { this.bridge.close(4000, 'substituida') } catch {}
    }
    this.bridge = b
  }
  detach(b: Bridge) {
    if (this.bridge !== b) return
    this.bridge = null
    if (this.latest && !this.latest.answer) this.settle(this.latest, FALAS.desligado)
  }

  private settle(e: Entry, text: string) {
    e.answer = { text: text.slice(0, this.o.maxAnswerChars), at: this.o.now() }
    const rs = e.resolvers.splice(0)
    for (const r of rs) r({ text: e.answer.text })
  }

  onMessage(from: Bridge, raw: string) {
    if (from !== this.bridge) return
    let m: any
    try { m = JSON.parse(raw) } catch { return }
    if (m?.t === 'ping') { try { from.send('{"t":"pong"}') } catch {} return }
    const e = this.latest
    if (!e || m?.id !== e.id || e.answer) return
    if (m.t === 'answer' && typeof m.text === 'string') this.settle(e, m.text)
    else if (m.t === 'refused') this.settle(e, FALAS.recusado)
  }

  private prune(now: number) {
    for (const [k, until] of this.seen) if (until <= now) this.seen.delete(k)
    if (this.seen.size > 2000) this.seen.clear() // teto de memoria; a janela de 150 s do carimbo ainda protege
    this.hits = this.hits.filter(t => t > now - 3_600_000)
    if (this.latest?.answer && now - this.latest.answer.at > this.o.readyTtlMs) this.latest = null
  }

  private wait(e: Entry, ms: number): Promise<{ text: string } | null> {
    if (e.answer) return Promise.resolve({ text: e.answer.text })
    return new Promise(res => {
      const t = setTimeout(() => { const i = e.resolvers.indexOf(done); if (i >= 0) e.resolvers.splice(i, 1); res(null) }, ms)
      const done = (a: { text: string } | null) => { clearTimeout(t); res(a) }
      e.resolvers.push(done)
    })
  }

  private speak(text: string): AskOut { return { status: 'ok', speech: text, end: false } } // sessao fica aberta uns segundos: da para emendar outra pergunta sem dizer o nome
  private thinking(): AskOut { return { status: 'ok', speech: FALAS.pensando, end: false, reprompt: FALAS.repromptPensando } }

  async handle(a: AskIn): Promise<AskOut> {
    const now = this.o.now()
    this.prune(now)
    if (!a.requestId || this.seen.has(a.requestId)) return { status: 'replay' }
    this.seen.set(a.requestId, now + this.o.seenTtlMs)
    if (this.hits.length >= this.o.maxPerHour) return { status: 'ok', speech: FALAS.limite, end: true }
    this.hits.push(now)

    if (a.kind === 'continue') {
      const e = this.latest
      if (!e) return this.speak(FALAS.nadaPendente)
      const r = await this.wait(e, this.o.waitMs)
      if (r) { if (this.latest === e) this.latest = null; return this.speak(r.text) }
      return this.thinking()
    }

    // Pergunta nova: o PC precisa estar ligado; senao nem guarda a pergunta.
    if (!this.bridge || !a.body64 || !a.certUrl || !a.sig) return this.speak(FALAS.desligado)
    const e: Entry = { id: a.requestId, resolvers: [] }
    this.latest = e   // uma resposta pendente por vez; a antiga, se chegar, e ignorada
    try {
      this.bridge.send(JSON.stringify({ t: 'ask', id: e.id, body64: a.body64, certUrl: a.certUrl, sig: a.sig }))
    } catch { this.latest = null; return this.speak(FALAS.desligado) }
    const r = await this.wait(e, this.o.waitMs)
    if (r) { if (this.latest === e) this.latest = null; return this.speak(r.text) }
    return this.thinking()
  }
}
