// Garante que os oculos continuam como antes quando a ponte da Alexa NAO esta ligada.
import { expect, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { Database } from 'bun:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('sem ponte da Alexa: mensagem do celular, resposta (com e sem reply_to) em broadcast, registro em "Glasses"', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vc-glass-'))
  const s = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('') }); const port = s.port; s.stop(true)
  const TOKEN = 'd'.repeat(32), dbPath = join(dir, 'a.sqlite')
  const notes: any[] = []
  const t = new StdioClientTransport({
    command: process.execPath, args: [join(import.meta.dir, '..', 'server.ts')], stderr: 'pipe',
    env: { VISIONCLAUDE_PORT: String(port), VISIONCLAUDE_HOST: '127.0.0.1', VISIONCLAUDE_TOKEN: TOKEN, VISIONCLAUDE_NO_BROWSER: '1',
      VISIONCLAUDE_STATE_DIR: join(dir, 'estado'), VISIONCLAUDE_ACTIVITY_DB: dbPath },
  })
  const c = new Client({ name: 't', version: '1' }, { capabilities: {} })
  c.fallbackNotificationHandler = async (n: any) => { if (n.method === 'notifications/claude/channel') notes.push(n.params) }
  await c.connect(t)
  try {
    expect(c.getInstructions()).not.toContain('source="alexa"')
    const got: any[] = []
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Authorization: `Bearer ${TOKEN}` } } as any)
    ws.onmessage = e => { const m = JSON.parse(String(e.data)); if (m.type === 'reply') got.push(m) }
    while (ws.readyState !== 1) await Bun.sleep(10)
    const say = (text: string, source = 'rayban') => fetch(`http://127.0.0.1:${port}/message`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ text, source }) })
    await say('que horas sao'); while (!notes.length) await Bun.sleep(10)
    expect(notes[0].meta.source).toBe('rayban')
    await c.callTool({ name: 'reply', arguments: { text: 'Tres horas' } })            // sem reply_to, como antes
    await c.callTool({ name: 'reply', arguments: { text: 'e meia' } })                // segunda fala para a mesma pergunta
    await say('outra pergunta', 'screen'); while (notes.length < 2) await Bun.sleep(10)
    expect(notes[1].meta.source).toBe('screen')
    await c.callTool({ name: 'reply', arguments: { text: 'Resposta dois', reply_to: notes[1].meta.message_id } })
    while (got.length < 3) await Bun.sleep(10)
    expect(got.map(g => g.text)).toEqual(['Tres horas', 'e meia', 'Resposta dois'])
    const db = new Database(dbPath, { readonly: true })
    const rows = db.query('SELECT where_, heard, said FROM interactions ORDER BY id').all() as any[]
    db.close()
    expect(rows).toEqual([
      { where_: 'Glasses', heard: 'que horas sao', said: 'Tres horas e meia' },
      { where_: 'Glasses', heard: 'outra pergunta', said: 'Resposta dois' },
    ])
    ws.close()
  } finally { await c.close(); rmSync(dir, { recursive: true, force: true }) }
}, 20000)
