// Ajudantes SO de teste: gera certificados de mentira com o openssl e assina pedidos como a Alexa faria.
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const OPENSSL = process.env.OPENSSL ?? 'openssl'
export const SKILL_ID = 'amzn1.ask.skill.00000000-test-skill'
export const USER_ID = 'amzn1.ask.account.TESTUSER'
export const PERSON_ID = 'amzn1.ask.person.TESTPERSON'
export const CERT_URL = 'https://s3.amazonaws.com/echo.api/echo-api-cert-test.pem'

function run(args: string[], cwd: string) {
  const r = Bun.spawnSync([OPENSSL, ...args], { cwd, stdout: 'pipe', stderr: 'pipe' })
  if (r.exitCode !== 0) throw new Error(`openssl ${args[0]}: ${r.stderr.toString().slice(0, 300)}`)
}

export type TestPki = {
  leafPem: string; chainPem: string; caPem: string; leafKey: CryptoKey; caDer: Uint8Array; leafDer: Uint8Array
}
export async function makePki(o: { san?: string; days?: number; startOffsetDays?: number } = {}): Promise<TestPki> {
  const dir = mkdtempSync(join(tmpdir(), 'alexa-pki-'))
  try {
    run(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.pem', '-subj', '/CN=Teste CA', '-days', '30'], dir)
    run(['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'leaf.key', '-out', 'leaf.csr', '-subj', '/CN=echo-api.amazon.com'], dir)
    writeFileSync(join(dir, 'ext.cnf'), `subjectAltName=DNS:${o.san ?? 'echo-api.amazon.com'}\n`)
    const days = String(o.days ?? 30)
    const args = ['x509', '-req', '-in', 'leaf.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'leaf.pem', '-days', days, '-extfile', 'ext.cnf', '-sha256']
    if (o.startOffsetDays) { args.push('-not_before', offsetStamp(o.startOffsetDays), '-not_after', offsetStamp(o.startOffsetDays + (o.days ?? 30))) }
    run(args, dir)
    const leafPem = readFileSync(join(dir, 'leaf.pem'), 'utf8')
    const caPem = readFileSync(join(dir, 'ca.pem'), 'utf8')
    const keyPem = readFileSync(join(dir, 'leaf.key'), 'utf8')
    run(['pkcs8', '-topk8', '-nocrypt', '-in', 'leaf.key', '-out', 'leaf8.key'], dir)
    const k8 = readFileSync(join(dir, 'leaf8.key'), 'utf8')
    void keyPem
    const der = (pem: string) => Uint8Array.from(atob(pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')), c => c.charCodeAt(0))
    const leafKey = await crypto.subtle.importKey('pkcs8', der(k8), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
    return { leafPem, caPem, chainPem: leafPem + caPem, leafKey, caDer: der(caPem), leafDer: der(leafPem) }
  } finally { rmSync(dir, { recursive: true, force: true }) }
}
function offsetStamp(days: number): string {
  const d = new Date(Date.now() + days * 86_400_000)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`
}

export type BodyOpts = { text?: string; requestId?: string; ts?: number; skill?: string; user?: string; person?: string | null; intent?: string; type?: string }
export function makeBody(o: BodyOpts = {}): string {
  const ts = new Date(o.ts ?? Date.now()).toISOString()
  const system: any = {
    application: { applicationId: o.skill ?? SKILL_ID },
    user: { userId: o.user ?? USER_ID },
  }
  if (o.person !== null) system.person = { personId: o.person ?? PERSON_ID }
  const type = o.type ?? 'IntentRequest'
  const request: any = { type, requestId: o.requestId ?? `amzn1.echo-api.request.${Math.random().toString(36).slice(2)}`, timestamp: ts, locale: 'pt-BR' }
  if (type === 'IntentRequest') {
    const name = o.intent ?? 'PerguntarIntent'
    request.intent = { name, slots: name === 'PerguntarIntent' ? { pergunta: { name: 'pergunta', value: o.text ?? 'que horas são' } } : {} }
  }
  return JSON.stringify({ version: '1.0', session: { application: system.application, user: system.user }, context: { System: system }, request })
}

export async function sign(key: CryptoKey, body: string | Uint8Array): Promise<string> {
  const data = typeof body === 'string' ? new TextEncoder().encode(body) : body
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, data))
  let s = ''
  for (const b of sig) s += String.fromCharCode(b)
  return btoa(s)
}
