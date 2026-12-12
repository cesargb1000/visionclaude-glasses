// Roteamento das respostas por mensagem (OS-154f). Antes: uma pergunta pendente so e resposta em "broadcast".
// Agora: cada mensagem lembra de onde veio (oculos/celular = 'ws', Alexa = 'alexa') e a resposta volta so para la.
export type Origin = 'ws' | 'alexa'
export type Pending = { id: string; ts: number; text: string; image: boolean; origin: Origin }
export type Recent = { id: string; origin: Origin; at: number; row?: number }

const PENDING_TTL_MS = 600_000
const RECENT_TTL_MS = 120_000

export class Router {
  private pend = new Map<string, Pending>()
  private recent = new Map<string, Recent>()
  private lastReplied: Recent | null = null
  constructor(private now: () => number = () => Date.now()) {}

  add(p: Pending) {
    this.prune()
    this.pend.set(p.id, p)
  }
  get size() { return this.pend.size }

  private prune() {
    const n = this.now()
    for (const [k, p] of this.pend) if (n - p.ts > PENDING_TTL_MS) this.pend.delete(k)
    for (const [k, r] of this.recent) if (n - r.at > RECENT_TTL_MS) this.recent.delete(k)
  }

  // Descobre a quem a resposta pertence.
  // 1) reply_to conhecido (pendente ou ja respondido ha pouco); 2) sem reply_to: a pendente mais antiga (o Claude
  // responde na ordem); 3) a ultima respondida ha menos de 2 min (segunda fala para a mesma pergunta).
  // Retorna { pending } na primeira resposta, { recent } nas seguintes, ou nada (comportamento antigo: so os oculos).
  route(replyTo?: string): { pending?: Pending; recent?: Recent; origin: Origin } {
    this.prune()
    if (replyTo) {
      const p = this.pend.get(replyTo)
      if (p) { this.pend.delete(p.id); return { pending: p, origin: p.origin } }
      const r = this.recent.get(replyTo)
      if (r) return { recent: r, origin: r.origin }
    }
    // Sem reply_to (ou id desconhecido): a pendente mais antiga.
    const first = this.pend.values().next().value as Pending | undefined
    if (first) { this.pend.delete(first.id); return { pending: first, origin: first.origin } }
    if (this.lastReplied && this.now() - this.lastReplied.at < RECENT_TTL_MS) {
      return { recent: this.lastReplied, origin: this.lastReplied.origin }
    }
    return { origin: 'ws' }
  }

  answered(id: string, origin: Origin, row?: number): Recent {
    const r: Recent = { id, origin, at: this.now(), row }
    this.recent.set(id, r)
    this.lastReplied = r
    return r
  }
}
