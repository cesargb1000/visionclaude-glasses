// Gera interaction-model-pt-BR.json a partir de alexa/shared/intents.ts. Rodar: bun alexa/skill/gerar-modelo.ts
import { QUESTION_INTENTS } from '../shared/intents'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const arq = join(import.meta.dir, 'interaction-model-pt-BR.json')
const m = JSON.parse(readFileSync(arq, 'utf8'))
const lm = m.interactionModel.languageModel
lm.invocationName = 'jarvis'
const fixas = lm.intents.filter((i: any) => !i.name.startsWith('Q_') && !i.name.startsWith('Pergunta') || i.name === 'PerguntarIntent')
const novas = Object.entries(QUESTION_INTENTS)
  .filter(([n]) => n !== 'PerguntarIntent')
  .map(([n, w]) => ({ name: n, slots: [{ name: 'pergunta', type: 'AMAZON.SearchQuery' }], samples: [`${w} {pergunta}`] }))
// A Alexa recusa a mesma frase em duas intents: tira da PerguntarIntent as aberturas que ja tem intent propria.
const usadas = new Set(Object.values(QUESTION_INTENTS).filter(Boolean).map(w => `${w} {pergunta}`))
for (const i of fixas) if (i.name === 'PerguntarIntent') i.samples = i.samples.filter((s: string) => !usadas.has(s))
lm.intents = [...fixas, ...novas]
writeFileSync(arq, JSON.stringify(m, null, 2) + '\n')
console.log('intents:', lm.intents.length)
