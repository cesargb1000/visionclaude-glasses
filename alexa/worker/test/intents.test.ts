import { expect, test } from 'bun:test'
import { questionText, isQuestionIntent } from '../../shared/intents'

const b = (name: string, value?: string) => ({ request: { type: 'IntentRequest', intent: { name, slots: { pergunta: { value } } } } })

test('palavra de pergunta volta ao comeco', () => {
  expect(questionText(b('PerguntaQue', 'dia é hoje'))).toBe('que dia é hoje')
  expect(questionText(b('PerguntaPorQue', 'o céu é azul'))).toBe('por que o céu é azul')
  expect(questionText(b('PerguntarIntent', 'que dia é hoje'))).toBe('que dia é hoje')
})

test('intent que nao e de pergunta ou slot vazio da vazio', () => {
  expect(isQuestionIntent('ContinuarIntent')).toBe(false)
  expect(isQuestionIntent('toString')).toBe(false)
  expect(questionText(b('ContinuarIntent', 'x'))).toBe('')
  expect(questionText(b('PerguntaQue', '  '))).toBe('')
  expect(questionText(b('PerguntaQue'))).toBe('')
})
