// Intents de pergunta da skill (OS-154f). O AMAZON.SearchQuery exige uma palavra antes do slot,
// entao cada palavra de abertura tem a sua intent e a palavra volta para o comeco do texto.
// "Alexa, pergunte ao Volt que dia e hoje" -> Q_que + "dia e hoje" -> "que dia e hoje".
// O modelo de interacao (alexa/skill/interaction-model-pt-BR.json) e gerado desta mesma lista.
export const CARRIERS: string[] = [
  // perguntas
  'que', 'o que', 'qual', 'quais', 'quem', 'como', 'quando', 'onde', 'aonde', 'quanto', 'quanta', 'quantos', 'quantas',
  'por que', 'porque', 'pra que', 'para que', 'será que', 'é verdade que', 'é', 'está', 'tem', 'existe', 'vai', 'vale',
  'posso', 'devo', 'consigo', 'dá pra', 'você', 'você sabe', 'sabe', 'e se', 'se',
  // pedidos
  'me diga', 'diga', 'me fala', 'me fale', 'fala', 'fale', 'me explica', 'me explique', 'explica', 'explique',
  'me conta', 'me conte', 'conta', 'conte', 'pesquisa', 'pesquise', 'procura', 'procure', 'busca', 'busque',
  'traduz', 'traduza', 'calcula', 'calcule', 'resume', 'resuma', 'compara', 'compare', 'me ajuda', 'me ajude',
  'me sugere', 'me sugira', 'sugira', 'me recomenda', 'me recomende', 'recomende', 'me dá', 'me dê', 'lê', 'leia',
  'abre', 'abra', 'olha', 'olhe', 'veja', 'verifica', 'verifique', 'confere', 'confira', 'lembra', 'lembre',
  'anota', 'anote', 'escreve', 'escreva', 'faz', 'faça', 'cria', 'crie', 'manda', 'mande', 'preciso', 'quero',
  'queria', 'gostaria de', 'tô', 'estou', 'eu', 'e', 'e o', 'e a', 'e os', 'e as', 'mas', 'então', 'agora',
]

function slug(w: string): string {
  return w.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z]+/g, '_')
}

// "Alexa, pergunte ao Volt QUE dia e hoje": a Alexa engole o "que" logo depois do nome da skill e manda so
// "dia e hoje". Estas palavras costumam vir depois do "que": a intent delas devolve "que " na frente.
export const QUE_WORDS: string[] = [
  'dia', 'dias', 'horas', 'hora', 'horário', 'tempo', 'ano', 'mês', 'semana', 'data', 'time', 'filme', 'série',
  'música', 'livro', 'lugar', 'tipo', 'idade', 'temperatura', 'tal', 'cor', 'comida', 'notícia', 'notícias', 'número',
  'jogo', 'canal', 'roupa', 'presente', 'remédio', 'cidade', 'país', 'língua', 'nome', 'marca', 'carro', 'restaurante',
]

// nome da intent -> texto que volta na frente da pergunta
export const QUESTION_INTENTS: Record<string, string> = { PerguntarIntent: '' }
// nome da intent -> palavra falada antes do slot (a frase de exemplo do modelo)
export const SPOKEN: Record<string, string> = {}
function add(prefixo: string, spoken: string, text: string) {
  // "e" e "é" viram o mesmo slug: o segundo ganha uma letra para nao sobrescrever o primeiro.
  let n = prefixo + slug(spoken), k = 2
  while (QUESTION_INTENTS[n] !== undefined) n = prefixo + slug(spoken) + '_' + String.fromCharCode(96 + k++) // a Alexa nao aceita numero no nome
  QUESTION_INTENTS[n] = text
  SPOKEN[n] = spoken
}
for (const w of CARRIERS) add('Q_', w, w)
for (const w of QUE_WORDS) add('QQ_', w, 'que ' + w)

export function isQuestionIntent(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(QUESTION_INTENTS, name)
}

// Texto da pergunta, com a palavra de abertura de volta no comeco. '' se nao for intent de pergunta ou vier vazio.
export function questionText(body: any): string {
  const name = String(body?.request?.intent?.name ?? '')
  if (!isQuestionIntent(name)) return ''
  const slot = String(body?.request?.intent?.slots?.pergunta?.value ?? '').trim()
  if (!slot) return ''
  const w = QUESTION_INTENTS[name]
  return w ? `${w} ${slot}` : slot
}
