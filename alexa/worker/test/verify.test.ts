import { describe, expect, test, beforeAll } from 'bun:test'
import { verifyAlexaRequest, normalizeCertUrl, type VerifyOpts } from '../../shared/alexa-verify'
import { makePki, makeBody, sign, SKILL_ID, USER_ID, CERT_URL, type TestPki } from '../../shared/test-helpers'

let pki: TestPki
beforeAll(async () => { pki = await makePki() })

async function base(over: Partial<VerifyOpts> & { body?: string } = {}): Promise<VerifyOpts> {
  const body = over.body ?? makeBody()
  return {
    rawBody: new TextEncoder().encode(body),
    certUrl: CERT_URL,
    signatureB64: await sign(pki.leafKey, body),
    now: Date.now(),
    skillId: SKILL_ID,
    userId: USER_ID,
    fetchPem: async () => pki.chainPem,
    ...over,
  }
}

describe('URL do certificado', () => {
  test('aceita a forma certa (inclusive host em maiusculas e porta 443)', () => {
    expect(normalizeCertUrl('https://s3.amazonaws.com/echo.api/a.pem')).toBe('https://s3.amazonaws.com/echo.api/a.pem')
    expect(normalizeCertUrl('https://S3.AMAZONAWS.COM:443/echo.api/a.pem')).toBe('https://s3.amazonaws.com/echo.api/a.pem')
    expect(normalizeCertUrl('https://s3.amazonaws.com/echo.api/../echo.api/a.pem')).toBe('https://s3.amazonaws.com/echo.api/a.pem')
  })
  test.each([
    ['http', 'http://s3.amazonaws.com/echo.api/a.pem'],
    ['outro host', 'https://s3.amazonaws.com.evil.com/echo.api/a.pem'],
    ['subdominio', 'https://evil.s3.amazonaws.com/echo.api/a.pem'],
    ['arroba', 'https://s3.amazonaws.com@evil.com/echo.api/a.pem'],
    ['porta', 'https://s3.amazonaws.com:8443/echo.api/a.pem'],
    ['caminho errado', 'https://s3.amazonaws.com/other/a.pem'],
    ['escapa do caminho', 'https://s3.amazonaws.com/echo.api/../evil/a.pem'],
    ['escapa codificado', 'https://s3.amazonaws.com/echo.api/%2e%2e/evil/a.pem'],
    ['barra invertida', 'https://s3.amazonaws.com/echo.api\\..\\evil/a.pem'],
    ['vazio', ''],
  ])('recusa %s', (_n, u) => { expect(normalizeCertUrl(u)).toBeNull() })
})

describe('verifyAlexaRequest', () => {
  test('pedido valido passa e devolve o corpo', async () => {
    const r = await verifyAlexaRequest(await base())
    expect(r.ok).toBe(true)
  })
  test('cadeia com raiz confiavel passa; com raiz nao confiavel falha', async () => {
    const o = await base({ rootCheck: async () => true })
    expect((await verifyAlexaRequest(o)).ok).toBe(true)
    const o2 = await base({ rootCheck: async () => false })
    expect(await verifyAlexaRequest(o2)).toEqual({ ok: false, reason: 'certificado' })
  })
  test('assinatura de outro corpo', async () => {
    const o = await base()
    o.signatureB64 = await sign(pki.leafKey, makeBody({ text: 'outra coisa' }))
    expect(await verifyAlexaRequest(o)).toEqual({ ok: false, reason: 'assinatura' })
  })
  test('corpo alterado em 1 byte depois de assinado', async () => {
    const o = await base()
    const raw = new Uint8Array(o.rawBody); raw[raw.length - 3] ^= 1
    // continua JSON valido? se nao, cai em corpo; o essencial e: nunca passa
    const r = await verifyAlexaRequest({ ...o, rawBody: raw })
    expect(r.ok).toBe(false)
  })
  test('assinatura vazia, lixo e ausente', async () => {
    for (const s of ['', 'AAAA', '!!!', null]) {
      const r = await verifyAlexaRequest({ ...(await base()), signatureB64: s as any })
      expect(r.ok).toBe(false)
    }
  })
  test('hora velha (200 s) e futura (200 s)', async () => {
    for (const d of [-200_000, 200_000]) {
      const body = makeBody({ ts: Date.now() + d })
      expect(await verifyAlexaRequest(await base({ body }))).toEqual({ ok: false, reason: 'hora' })
    }
  })
  test('hora dentro de 149 s passa', async () => {
    const body = makeBody({ ts: Date.now() - 149_000 })
    expect((await verifyAlexaRequest(await base({ body }))).ok).toBe(true)
  })
  test('skill errada e user errado', async () => {
    expect(await verifyAlexaRequest(await base({ body: makeBody({ skill: 'amzn1.ask.skill.outra' }) }))).toEqual({ ok: false, reason: 'skill' })
    expect(await verifyAlexaRequest(await base({ body: makeBody({ user: 'amzn1.ask.account.OUTRO' }) }))).toEqual({ ok: false, reason: 'user' })
  })
  test('URL de certificado ruim', async () => {
    expect(await verifyAlexaRequest(await base({ certUrl: 'http://s3.amazonaws.com/echo.api/x.pem' }))).toEqual({ ok: false, reason: 'url' })
  })
  test('corpo que nao e JSON', async () => {
    const body = 'nao e json'
    expect(await verifyAlexaRequest(await base({ body }))).toEqual({ ok: false, reason: 'corpo' })
  })
  test('certificado sem o nome echo-api.amazon.com', async () => {
    const bad = await makePki({ san: 'outro.exemplo.com' })
    const body = makeBody()
    const r = await verifyAlexaRequest({ ...(await base({ body })), fetchPem: async () => bad.chainPem, signatureB64: await sign(bad.leafKey, body) })
    expect(r).toEqual({ ok: false, reason: 'certificado' })
  })
  test('certificado vencido', async () => {
    const old = await makePki({ days: 5, startOffsetDays: -20 })
    const body = makeBody()
    const r = await verifyAlexaRequest({ ...(await base({ body })), fetchPem: async () => old.chainPem, signatureB64: await sign(old.leafKey, body) })
    expect(r).toEqual({ ok: false, reason: 'certificado' })
  })
  test('cadeia quebrada (intermediario nao assinou a folha)', async () => {
    const other = await makePki()
    const body = makeBody()
    const r = await verifyAlexaRequest({ ...(await base({ body })), fetchPem: async () => pki.leafPem + other.caPem })
    expect(r).toEqual({ ok: false, reason: 'certificado' })
  })
  test('falha ao baixar o certificado', async () => {
    const r = await verifyAlexaRequest({ ...(await base()), fetchPem: async () => { throw new Error('rede') } })
    expect(r).toEqual({ ok: false, reason: 'certificado' })
  })
  test('cache de certificado evita baixar de novo', async () => {
    let n = 0
    const cache = new Map()
    const f = async () => { n++; return pki.chainPem }
    await verifyAlexaRequest({ ...(await base()), fetchPem: f, cache })
    await verifyAlexaRequest({ ...(await base()), fetchPem: f, cache })
    expect(n).toBe(1)
  })
  test('tempo de CPU da conferencia (referencia para o limite de 10 ms do plano gratis)', async () => {
    const o = await base({ cache: new Map() })
    await verifyAlexaRequest(o) // aquece e preenche o cache
    const t0 = performance.now()
    for (let i = 0; i < 20; i++) await verifyAlexaRequest({ ...o })
    const ms = (performance.now() - t0) / 20
    console.log(`conferencia com certificado em cache: ${ms.toFixed(2)} ms por pedido (Bun neste PC)`)
    expect(ms).toBeLessThan(50)
  })
})
