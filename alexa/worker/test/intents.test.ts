import { expect, test } from 'bun:test'
import { questionText, isQuestionIntent } from '../../shared/intents'

const b = (name: string, value?: string) => ({ request: { type: 'IntentRequest', intent: { name, slots: { pergunta: { value } } } } })

test('palavra de pergunta volta ao comeco', () => {
  expect(questionText(b('Q_que', 'dia é hoje'))).toBe('que dia é hoje')
  expect(questionText(b('Q_por_que', 'o céu é azul'))).toBe('por que o céu é azul')
  expect(questionText(b('PerguntarIntent', 'que dia é hoje'))).toBe('que dia é hoje')
})

test('intent que nao e de pergunta ou slot vazio da vazio', () => {
  expect(isQuestionIntent('ContinuarIntent')).toBe(false)
  expect(isQuestionIntent('toString')).toBe(false)
  expect(questionText(b('ContinuarIntent', 'x'))).toBe('')
  expect(questionText(b('Q_que', '  '))).toBe('')
  expect(questionText(b('Q_que'))).toBe('')
})

test('"que" engolido pela Alexa volta na frente', () => {
  expect(questionText(b('QQ_dia', 'é hoje'))).toBe('que dia é hoje')
  expect(questionText(b('QQ_horas', 'são'))).toBe('que horas são')
  expect(questionText(b('QQ_mes', 'estamos'))).toBe('que mês estamos')
})
