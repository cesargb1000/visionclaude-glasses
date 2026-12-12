// Gera interaction-model-pt-BR.json a partir de alexa/shared/intents.ts. Rodar: bun alexa/skill/gerar-modelo.ts
import { QUESTION_INTENTS, SPOKEN } from '../shared/intents'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const arq = join(import.meta.dir, 'interaction-model-pt-BR.json')
const m = JSON.parse(readFileSync(arq, 'utf8'))
const lm = m.interactionModel.languageModel
lm.invocationName = 'bolt'
const fixas = lm.intents.filter((i: any) => !i.name.startsWith('Q_') && !i.name.startsWith('QQ_') && !i.name.startsWith('Pergunta') || i.name === 'PerguntarIntent')
const novas = Object.entries(QUESTION_INTENTS)
  .filter(([n]) => n !== 'PerguntarIntent')
  .map(([n]) => ({ name: n, slots: [{ name: 'pergunta', type: 'AMAZON.SearchQuery' }], samples: [`${SPOKEN[n]} {pergunta}`] }))
// A Alexa recusa a mesma frase em duas intents: tira da PerguntarIntent as aberturas que ja tem intent propria.
const usadas = new Set(Object.values(SPOKEN).map(w => `${w} {pergunta}`))
for (const i of fixas) if (i.name === 'PerguntarIntent') i.samples = i.samples.filter((s: string) => !usadas.has(s))
// Sem a FallbackIntent: com ela, perguntas validas ('pergunte ao Bolt se vai chover') caiam em 'Nao entendi'.
// Sem ela, a Alexa manda tudo para a intent de pergunta mais proxima, que e o que se quer aqui.
lm.intents = [...fixas.filter((i: any) => i.name !== 'AMAZON.FallbackIntent'), ...novas]
writeFileSync(arq, JSON.stringify(m, null, 2) + '\n')
console.log('intents:', lm.intents.length)
