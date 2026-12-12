// Worker da Alexa (OS-154f). So conexao de saida do PC: o PC abre um WebSocket aqui; nada abre no PC.
// Sem console.log em lugar nenhum (observability desligada no wrangler.toml).
import { handleAlexa, tokenOk, type Env } from './handler'
import { BrokerCore, DEFAULTS } from './broker'
import type { CertCache } from '../../shared/alexa-verify'

declare const WebSocketPair: any

const cache: CertCache = new Map()

async function fetchPem(url: string): Promise<string> {
  // Workers nao aceita redirect 'error' (lanca na hora); 'manual' + exigir 200 tem o mesmo efeito: redirecionamento e recusado.
  const r = await fetch(url, { redirect: 'manual' })
  if (r.status !== 200) throw new Error('cert')
  return await r.text()
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url)
    const broker = () => env.BROKER.get(env.BROKER.idFromName('unico'))

    if (url.pathname === '/bridge') {
      if (req.method !== 'GET') return new Response(null, { status: 405 })
      // 401 ANTES de aceitar a conexao; token so no cabecalho, nunca na URL.
      if (url.search !== '' || !tokenOk(req.headers.get('authorization'), env)) return new Response(null, { status: 401 })
      if ((req.headers.get('upgrade') ?? '').toLowerCase() !== 'websocket') return new Response(null, { status: 426 })
      return broker().fetch(req)
    }

    // So no modo de cadastro: o PC busca o ultimo user ID visto (com o mesmo token da ponte, cabecalho Authorization).
    if (url.pathname === '/cadastro') {
      if (req.method !== 'GET' || env.CADASTRO !== '1' || !tokenOk(req.headers.get('authorization'), env)) return new Response(null, { status: 401 })
      return broker().fetch('https://broker/cadastro')
    }

    return handleAlexa(req, env, {
      onReject: r => console.log('TEMP rejeitado:', r), // TEMP diagnostico: so o motivo
      now: () => Date.now(),
      fetchPem,
      cache,
      noteUser: async uid => { await broker().fetch('https://broker/cadastro', { method: 'POST', body: uid }) },
      ask: async a => {
        const r = await broker().fetch('https://broker/ask', { method: 'POST', body: JSON.stringify(a) })
        return await r.json()
      },
    })
  },
}

// Durable Object: uma instancia so ("unico"). Conexao normal (nao hibernante) para a pergunta/resposta ficar so na memoria.
export class Broker {
  core = new BrokerCore(DEFAULTS)
  // O user ID do cadastro fica no armazenamento do DO (a memoria some quando o DO dorme, segundos depois).
  storage: any
  constructor(state: any, _env: unknown) { this.storage = state?.storage }
  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url)
    if (url.pathname === '/bridge') {
      const pair = new WebSocketPair()
      const [client, server] = Object.values(pair) as any[]
      server.accept()
      const port = { send: (s: string) => server.send(s), close: (c: number, r: string) => server.close(c, r) }
      this.core.attach(port)
      server.addEventListener('message', (e: any) => this.core.onMessage(port, typeof e.data === 'string' ? e.data : ''))
      server.addEventListener('close', () => this.core.detach(port))
      server.addEventListener('error', () => this.core.detach(port))
      return new Response(null, { status: 101, webSocket: client } as any)
    }
    if (url.pathname === '/cadastro') {
      if (req.method === 'POST') { await this.storage.put('lastUser', (await req.text()).slice(0, 1000)); return new Response(null, { status: 204 }) }
      const userId = (await this.storage.get('lastUser')) ?? ''
      // Lido uma vez, apagado: o user ID nao fica guardado na Cloudflare depois do cadastro.
      if (userId) await this.storage.delete('lastUser')
      return Response.json({ userId })
    }
    if (url.pathname === '/ask' && req.method === 'POST') {
      return Response.json(await this.core.handle(await req.json()))
    }
    return new Response(null, { status: 404 })
  }
}
