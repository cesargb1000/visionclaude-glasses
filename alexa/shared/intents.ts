// Intents de pergunta da skill (OS-154f). O AMAZON.SearchQuery exige uma palavra antes do slot,
// entao cada palavra de pergunta tem a sua intent e a palavra volta para o comeco do texto.
// "Alexa, pergunte ao Jarvis que dia e hoje" -> PerguntaQue + "dia e hoje" -> "que dia e hoje".
export const QUESTION_INTENTS: Record<string, string> = {
  PerguntarIntent: '',
  PerguntaQue: 'que',
  PerguntaOQue: 'o que',
  PerguntaQual: 'qual',
  PerguntaQuais: 'quais',
  PerguntaQuem: 'quem',
  PerguntaComo: 'como',
  PerguntaQuando: 'quando',
  PerguntaOnde: 'onde',
  PerguntaQuanto: 'quanto',
  PerguntaQuantos: 'quantos',
  PerguntaPorQue: 'por que',
}

export function isQuestionIntent(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(QUESTION_INTENTS, name)
}

// Texto da pergunta, com a palavra de pergunta de volta no comeco. '' se nao for intent de pergunta ou vier vazio.
export function questionText(body: any): string {
  const name = String(body?.request?.intent?.name ?? '')
  if (!isQuestionIntent(name)) return ''
  const slot = String(body?.request?.intent?.slots?.pergunta?.value ?? '').trim()
  if (!slot) return ''
  const w = QUESTION_INTENTS[name]
  return w ? `${w} ${slot}` : slot
}
