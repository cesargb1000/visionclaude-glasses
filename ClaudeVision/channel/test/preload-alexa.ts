// SO PARA TESTE (carregado com `bun --preload`): no teste ponta a ponta o servidor nao pode falar com a Amazon.
// 1) o certificado "da Amazon" vem de um arquivo de teste; 2) a raiz de teste passa na conferencia de raiz.
// A lista de raizes do sistema e congelada, entao o preload faz a raiz de TESTE (e so ela) parecer confiavel.
// O server.ts de producao nao tem nenhum desvio de teste (a conferencia de raiz real e testada em bridge.test.ts).
import { readFileSync } from 'node:fs'
import { X509Certificate } from 'node:crypto'

const ca = readFileSync(process.env.TEST_CA_PEM!, 'utf8')
const chain = readFileSync(process.env.TEST_CHAIN_PEM!, 'utf8')
const testFp = new X509Certificate(ca).fingerprint256
const proto: any = X509Certificate.prototype
const origIssued = proto.checkIssued, origVerify = proto.verify
proto.checkIssued = function (o: any) { return this.fingerprint256 === testFp ? true : origIssued.call(this, o) }
proto.verify = function (k: any) { return this.fingerprint256 === testFp ? true : origVerify.call(this, k) }
const realFetch = globalThis.fetch
globalThis.fetch = ((u: any, ...a: any[]) =>
  String(u).startsWith('https://s3.amazonaws.com/echo.api/') ? Promise.resolve(new Response(chain)) : (realFetch as any)(u, ...a)) as any
