// Apoio da ponte da Alexa (OS-154f): filtro de saida, memoria dos oculos filtrada, limpeza de texto.
// Funcoes puras (a memoria recebe o banco de fora) para poder testar sem Alexa.

export const NAO_POSSO = 'Não posso dizer isso.'
export const MAX_SAIDA = 1500

const PATH_RE = /([A-Za-z]:[\\/]|\\\\[\w.-]+\\|\/(Users|home|etc|var|mnt|opt)\/|\.claude\b|\.env\b|\.ssh\b)/i
const TOKEN_RE = /[A-Za-z0-9_\-]{24,}/
// 20+ hex ou base64 seguidos tambem contam como segredo (chaves tipicas).
const BUSINESS_RE = /\b(cliente|aluno|alunos|venda|vendas|vendi|conta|cnpj|cpf|rg|fatura|boleto|pix|sal[aá]rio|banco|saldo|extrato|sa[uú]de|rem[eé]dio|m[eé]dico|consulta m[eé]dica|diagn[oó]stico|exame)\b|R\$/i

// Texto falado e dividido em pedacos de 40+ caracteres; se algum pedaco do CLAUDE.md da sessao aparece na resposta, barra.
export function filterOutput(text: string, claudeMd = ''): string {
  let t = String(text ?? '').trim()
  if (!t) return NAO_POSSO
  if (PATH_RE.test(t) || TOKEN_RE.test(t)) return NAO_POSSO
  for (const line of claudeMd.split(/\r?\n/)) {
    const l = line.trim()
    if (l.length >= 40 && t.includes(l)) return NAO_POSSO
  }
  t = stripMarkdown(t)
  if (t.length > MAX_SAIDA) t = t.slice(0, MAX_SAIDA - 1).trimEnd() + '…'
  return t
}

export function stripMarkdown(s: string): string {
  return s
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s*/gm, '')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/[*_~]{1,3}/g, '')
    .replace(/\s*\n+\s*/g, '. ')
    .replace(/\.\s*\./g, '.')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

// A fala vira texto de uma linha, sem colchetes (nao pode imitar a marca "[voz ...]" que o servidor poe).
export function cleanSpoken(s: string): string {
  return String(s ?? '').replace(/[\[\]\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, 500)
}

export const MARCA_DESCONHECIDA = '[voz não reconhecida: só pesquisa na internet, não ler arquivos nem memória]'
export const MARCA_CESAR = '[voz reconhecida do César]'

export type Row = { ts: number; heard: string | null; said: string | null; meta: string | null; where_: string }
export type MemoryDb = { query: (sql: string) => { all: (...a: any[]) => any[] } }

// Ultimas trocas dos oculos (24 h, ate 10, so texto). Fora: troca com foto, assunto de empresa/saude/dinheiro, caminho.
export function glassesMemory(db: MemoryDb | null, glassesWhere: string, nowMs: number, limit = 10): string[] {
  if (!db) return []
  let rows: Row[] = []
  try {
    rows = db.query('SELECT ts, heard, said, meta, where_ FROM interactions WHERE where_ = ? AND ts > ? ORDER BY ts DESC LIMIT 60')
      .all(glassesWhere, nowMs / 1000 - 86_400) as Row[]
  } catch { return [] }
  const out: string[] = []
  for (const r of rows) {
    if (out.length >= limit) break
    let meta: any = {}
    try { meta = JSON.parse(r.meta ?? '{}') } catch {}
    if (meta?.image) continue
    const heard = String(r.heard ?? '').trim(), said = String(r.said ?? '').trim()
    if (!heard && !said) continue
    const both = `${heard} ${said}`
    if (BUSINESS_RE.test(both) || PATH_RE.test(both) || TOKEN_RE.test(both)) continue
    out.push(`- ele perguntou: "${cleanSpoken(heard).slice(0, 200)}"; respondi: "${cleanSpoken(said).slice(0, 200)}"`)
  }
  return out.reverse()
}
