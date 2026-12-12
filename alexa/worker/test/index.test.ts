import { describe, expect, test } from 'bun:test'
import worker from '../src/index'

const T = 'a'.repeat(64)
const forwarded: Request[] = []
const env: any = {
  ALEXA_SKILL_ID: 's', ALEXA_USER_ID: 'u', BRIDGE_TOKEN: T,
  BROKER: { idFromName: () => 'id', get: () => ({ fetch: async (r: Request) => { forwarded.push(r); return new Response('ok') } }) },
}
const call = (path: string, init: RequestInit = {}) => worker.fetch(new Request('https://w.example' + path, init), env)

describe('rota /bridge (WebSocket do PC)', () => {
  test('sem token, token errado, token na URL, metodo errado: 401/405 e o Durable Object nem e acordado', async () => {
    forwarded.length = 0
    expect((await call('/bridge', { headers: { upgrade: 'websocket' } })).status).toBe(401)
    expect((await call('/bridge', { headers: { upgrade: 'websocket', authorization: 'Bearer ' + 'b'.repeat(64) } })).status).toBe(401)
    expect((await call('/bridge?token=' + T, { headers: { upgrade: 'websocket' } })).status).toBe(401)
    expect((await call('/bridge?token=' + T, { headers: { upgrade: 'websocket', authorization: 'Bearer ' + T } })).status).toBe(401)
    expect((await call('/bridge', { method: 'POST', headers: { authorization: 'Bearer ' + T } })).status).toBe(405)
    expect(forwarded.length).toBe(0)
  })
  test('token certo sem upgrade: 426; com upgrade: repassa ao Durable Object', async () => {
    forwarded.length = 0
    expect((await call('/bridge', { headers: { authorization: 'Bearer ' + T } })).status).toBe(426)
    expect((await call('/bridge', { headers: { authorization: 'Bearer ' + T, upgrade: 'websocket' } })).status).toBe(200)
    expect(forwarded.length).toBe(1)
  })
  test('/cadastro: so com CADASTRO=1 e token certo', async () => {
    const auth = { authorization: 'Bearer ' + T }
    expect((await call('/cadastro', { headers: auth })).status).toBe(401)   // CADASTRO desligado
    const on = { ...env, CADASTRO: '1' }
    const c = (h: any, m = 'GET') => worker.fetch(new Request('https://w.example/cadastro', { method: m, headers: h }), on)
    expect((await c({})).status).toBe(401)
    expect((await c({ authorization: 'Bearer ' + 'b'.repeat(64) })).status).toBe(401)
    expect((await c(auth, 'POST')).status).toBe(401)
    expect((await c(auth)).status).toBe(200)
  })
  test('outros caminhos: 404; /alexa sem assinatura: 400', async () => {
    expect((await call('/')).status).toBe(404)
    expect((await call('/admin')).status).toBe(404)
    const r = await call('/alexa', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    expect(r.status).toBe(400)
  })
})
