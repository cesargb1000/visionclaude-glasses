// Conferencia dos pedidos da Alexa (OS-154f). Sem dependencias: so WebCrypto, roda no Worker e no Bun.
// Falha fechada: qualquer duvida vira { ok:false, reason }. Nunca registra o corpo nem o texto.
// Docs: https://developer.amazon.com/en-US/docs/alexa/custom-skills/host-a-custom-skill-as-a-web-service.html

export type Reason = 'url' | 'corpo' | 'hora' | 'certificado' | 'assinatura' | 'skill' | 'user'
export type VerifyResult = { ok: true; body: any } | { ok: false; reason: Reason }

export const MAX_SKEW_MS = 150_000
const CERT_HOST = 's3.amazonaws.com'
const CERT_PREFIX = '/echo.api/'
const CERT_SAN = 'echo-api.amazon.com'

// ── URL do certificado ────────────────────────────────────────────────────
export function normalizeCertUrl(raw: string | null | undefined): string | null {
  if (!raw || raw.length > 300) return null
  let u: URL
  try { u = new URL(raw) } catch { return null }
  if (u.protocol !== 'https:') return null
  if (u.hostname.toLowerCase() !== CERT_HOST) return null
  if (u.port !== '' && u.port !== '443') return null
  if (u.username || u.password) return null
  if (!u.pathname.startsWith(CERT_PREFIX)) return null
  if (u.pathname.includes('..') || u.pathname.includes('\\')) return null
  return `https://${CERT_HOST}${u.pathname}`
}

// ── Leitor DER minimo ─────────────────────────────────────────────────────
type Tlv = { tag: number; o: number; start: number; end: number }
function tlv(b: Uint8Array, o: number): Tlv {
  if (o + 2 > b.length) throw new Error('der')
  const tag = b[o]
  let l = b[o + 1]
  let hdr = 2
  if (l & 0x80) {
    const n = l & 0x7f
    if (n === 0 || n > 4 || o + 2 + n > b.length) throw new Error('der')
    l = 0
    for (let i = 0; i < n; i++) l = l * 256 + b[o + 2 + i]
    hdr = 2 + n
  }
  const start = o + hdr
  const end = start + l
  if (end > b.length) throw new Error('der')
  return { tag, o, start, end }
}
function kids(b: Uint8Array, t: Tlv): Tlv[] {
  const out: Tlv[] = []
  let p = t.start
  while (p < t.end) { const c = tlv(b, p); out.push(c); p = c.end }
  return out
}
function oid(b: Uint8Array, t: Tlv): string {
  const parts: number[] = []
  const first = b[t.start]
  parts.push(Math.floor(first / 40), first % 40)
  let v = 0
  for (let i = t.start + 1; i < t.end; i++) {
    v = v * 128 + (b[i] & 0x7f)
    if (!(b[i] & 0x80)) { parts.push(v); v = 0 }
  }
  return parts.join('.')
}
function parseTime(b: Uint8Array, t: Tlv): number {
  const s = new TextDecoder().decode(b.slice(t.start, t.end))
  let m: RegExpMatchArray | null
  if (t.tag === 0x17) {
    m = s.match(/^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/)
    if (!m) throw new Error('der')
    const yy = Number(m[1])
    return Date.UTC(yy >= 50 ? 1900 + yy : 2000 + yy, Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]))
  }
  if (t.tag === 0x18) {
    m = s.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/)
    if (!m) throw new Error('der')
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]))
  }
  throw new Error('der')
}

export type ParsedCert = {
  der: Uint8Array
  tbs: Uint8Array
  sigAlg: string
  signature: Uint8Array
  notBefore: number
  notAfter: number
  spki: Uint8Array
  san: string[]
}
export function parseCert(der: Uint8Array): ParsedCert {
  const root = tlv(der, 0)
  if (root.tag !== 0x30) throw new Error('der')
  const [tbs, sigAlg, sigBits] = kids(der, root)
  if (!tbs || !sigAlg || !sigBits || sigBits.tag !== 0x03) throw new Error('der')
  const tc = kids(der, tbs)
  let i = 0
  if (tc[i].tag === 0xa0) i++        // versao
  i++                                // serie
  i++                                // algoritmo (dentro do tbs)
  i++                                // emissor
  const validity = tc[i++]
  i++                                // titular
  const spki = tc[i++]
  if (!validity || !spki) throw new Error('der')
  const [nb, na] = kids(der, validity)
  const san: string[] = []
  const ext = tc.find(t => t.tag === 0xa3)
  if (ext) {
    const seq = kids(der, ext)[0]
    for (const e of kids(der, seq)) {
      const parts = kids(der, e)
      if (oid(der, parts[0]) !== '2.5.29.17') continue
      const octet = parts[parts.length - 1]
      const names = tlv(der, octet.start)
      for (const n of kids(der, names)) {
        if (n.tag === 0x82) san.push(new TextDecoder().decode(der.slice(n.start, n.end)).toLowerCase())
      }
    }
  }
  return {
    der,
    tbs: der.slice(tbs.o, tbs.end),
    sigAlg: oid(der, kids(der, sigAlg)[0]),
    signature: der.slice(sigBits.start + 1, sigBits.end),
    notBefore: parseTime(der, nb),
    notAfter: parseTime(der, na),
    spki: der.slice(spki.o, spki.end),
    san,
  }
}
const SIG_HASH: Record<string, string> = {
  '1.2.840.113549.1.1.5': 'SHA-1',
  '1.2.840.113549.1.1.11': 'SHA-256',
  '1.2.840.113549.1.1.12': 'SHA-384',
  '1.2.840.113549.1.1.13': 'SHA-512',
}

export function pemToDers(pem: string): Uint8Array[] {
  const out: Uint8Array[] = []
  const re = /-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----/g
  let m: RegExpExecArray | null
  while ((m = re.exec(pem))) out.push(b64ToBytes(m[1].replace(/\s+/g, '')))
  return out
}
export function b64ToBytes(s: string): Uint8Array {
  const bin = atob(s)
  const u = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i)
  return u
}

async function rsaVerify(spki: Uint8Array, hash: string, sig: Uint8Array, data: Uint8Array): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey('spki', spki, { name: 'RSASSA-PKCS1-v1_5', hash }, false, ['verify'])
    return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, sig, data)
  } catch { return false }
}

// ── Cadeia de certificados ────────────────────────────────────────────────
export type CertCache = Map<string, { certs: ParsedCert[]; until: number }>
export type VerifyOpts = {
  rawBody: Uint8Array
  certUrl: string | null | undefined
  signatureB64: string | null | undefined
  now: number
  skillId: string
  userId: string
  fetchPem: (url: string) => Promise<string>
  cache?: CertCache
  // Ancora de confianca (so o PC usa): recebe o ultimo certificado da cadeia e diz se uma raiz confiavel o emitiu.
  rootCheck?: (lastDer: Uint8Array) => Promise<boolean>
  // So para o modo de cadastro do Worker (CADASTRO=1): pula a comparacao do user ID e devolve o que veio.
  skipUser?: boolean
}

function sameText(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length === 0 || a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return d === 0
}

async function loadChain(url: string, o: VerifyOpts): Promise<ParsedCert[] | null> {
  const hit = o.cache?.get(url)
  if (hit && hit.until > o.now) return hit.certs
  let pem: string
  try { pem = await o.fetchPem(url) } catch { return null }
  if (pem.length > 20_000) return null
  let certs: ParsedCert[]
  try { certs = pemToDers(pem).map(parseCert) } catch { return null }
  if (certs.length === 0 || certs.length > 5) return null
  const leaf = certs[0]
  if (!(leaf.notBefore <= o.now && o.now <= leaf.notAfter)) return null
  if (!leaf.san.includes(CERT_SAN)) return null
  for (const c of certs) if (!(c.notBefore <= o.now && o.now <= c.notAfter)) return null
  for (let i = 0; i + 1 < certs.length; i++) {
    const h = SIG_HASH[certs[i].sigAlg]
    if (!h) return null
    if (!(await rsaVerify(certs[i + 1].spki, h, certs[i].signature, certs[i].tbs))) return null
  }
  if (o.rootCheck) {
    let ok = false
    try { ok = await o.rootCheck(certs[certs.length - 1].der) } catch { ok = false }
    if (!ok) return null
  }
  // Guarda no maximo 1 hora e nunca alem da validade do certificado.
  const until = Math.min(o.now + 3_600_000, ...certs.map(c => c.notAfter))
  o.cache?.set(url, { certs, until })
  return certs
}

export async function verifyAlexaRequest(o: VerifyOpts): Promise<VerifyResult> {
  const url = normalizeCertUrl(o.certUrl)
  if (!url) return { ok: false, reason: 'url' }
  if (!o.signatureB64 || o.signatureB64.length > 1024) return { ok: false, reason: 'assinatura' }

  let body: any
  try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(o.rawBody)) } catch { return { ok: false, reason: 'corpo' } }
  const ts = Date.parse(body?.request?.timestamp)
  if (!Number.isFinite(ts) || Math.abs(o.now - ts) > MAX_SKEW_MS) return { ok: false, reason: 'hora' }

  const chain = await loadChain(url, o)
  if (!chain) return { ok: false, reason: 'certificado' }

  let sig: Uint8Array
  try { sig = b64ToBytes(o.signatureB64) } catch { return { ok: false, reason: 'assinatura' } }
  // Assinatura sobre o corpo cru, byte a byte (nunca sobre JSON reescrito).
  if (!(await rsaVerify(chain[0].spki, 'SHA-256', sig, o.rawBody))) return { ok: false, reason: 'assinatura' }

  const appId = body?.context?.System?.application?.applicationId ?? body?.session?.application?.applicationId
  if (!sameText(String(appId ?? ''), o.skillId)) return { ok: false, reason: 'skill' }
  const uid = body?.context?.System?.user?.userId ?? body?.session?.user?.userId
  if (!o.skipUser && !sameText(String(uid ?? ''), o.userId)) return { ok: false, reason: 'user' }
  return { ok: true, body }
}
