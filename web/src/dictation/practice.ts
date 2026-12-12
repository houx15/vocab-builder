import { assetUrl, exampleOf, loadIndex, loadPack, wordById } from '../lib/content'
import type { Schemas } from '../lib/api'
import { useSession } from '../lib/session'

/** The demo URL is private, self-checked practice. It never creates an assignment or a grade. */
export const DEMO_ID = 'demo'
export type Assignment = Schemas['Dictation']
export type Sheet = Pick<Assignment, 'id' | 'title' | 'pace' | 'words' | 'dueAt'> & { practiceBook?: string }
export type Pace = Assignment['pace']
export const PACE_GAP_MS: Record<Pace, number> = { slow: 15000, normal: 10000, fast: 6000 }
export const PACE_LABEL: Record<Pace, string> = { slow: '慢', normal: '中', fast: '快' }

/** Up to 12 distinct words from the current book’s first three units, in a stable order across reloads. */
export async function loadDemoDictation(): Promise<Sheet> {
  const session = useSession.getState()
  const [idx, home] = await Promise.all([loadIndex(), session.home ?? session.loadHome()])
  const bookId = home?.currentBookId ?? idx.units[0]?.book.id
  const units = idx.units.filter((u) => u.book.id === bookId).slice(0, 3)
  const words: Sheet['words'] = []
  const seen = new Set<string>()
  const packs = await Promise.all(units.map((u) => loadPack(u.unit.id)))
  for (const pack of packs) {
    for (const w of pack.words) {
      if (words.length >= 12 || seen.has(w.text.toLowerCase())) continue
      seen.add(w.text.toLowerCase())
      words.push({ unitId: pack.unit.id, wordId: w.id, text: w.text, zh: w.zh, pos: w.pos ?? '' })
    }
    if (words.length >= 12) break
  }
  const order = words.map((w, i) => ({ w, k: (i * 7 + 3) % 11 })).sort((a, b) => a.k - b.k).map((x) => x.w)
  return { id: DEMO_ID, title: units[0]?.book.name ?? '自己练听写', practiceBook: bookId, pace: 'normal', words: order }
}

const HOMOPHONES = new Set(['sea', 'see', 'two', 'too', 'right', 'write', 'sun', 'son', 'four', 'for', 'eight', 'ate', 'here', 'hear', 'bye', 'buy', 'by', 'blue', 'blew', 'one', 'won', 'red', 'read', 'new', 'knew', 'flower', 'flour', 'eye', 'meet', 'meat'])

/** The server fixes the word order. Look up only audio in the local content packs. */
export async function readingsFor(words: Sheet['words']) {
  const unitIds = [...new Set(words.map((w) => w.unitId))]
  const packs = new Map(await Promise.all(unitIds.map(async (id) => [id, await loadPack(id)] as const)))
  return words.map(({ unitId, wordId, text }) => {
    const pack = packs.get(unitId)!
    const w = wordById(pack, wordId)
    if (!w?.audio) throw new Error('Missing word audio')
    const homophone = HOMOPHONES.has(text.toLowerCase())
    const sentence = homophone ? exampleOf(pack, w) : undefined
    return { audio: assetUrl(w.audio), homophone, sentenceAudio: sentence?.audio ? assetUrl(sentence.audio) : null }
  })
}

export interface Progress {
  stage: 'start' | 'listen' | 'photos' | 'result'
  pos: number
  pace: Pace
}

const progressKey = (student: string, id: string, book?: string) =>
  `dictation.v2.${student}.${id}` + (id === DEMO_ID && book ? `.${book}` : '')
const orderKey = (sheet: Sheet) => JSON.stringify(sheet.words.map((w) => [w.unitId, w.wordId]))

export function readProgress(student: string, id: string, sheet?: Sheet, book = sheet?.practiceBook): Progress {
  const initial: Progress = { stage: 'start', pos: 0, pace: sheet?.pace ?? 'normal' }
  try {
    const raw = localStorage.getItem(progressKey(student, id, book))
    if (!raw) return initial
    const { stage, pos, pace, order } = JSON.parse(raw)
    if (sheet && order !== orderKey(sheet)) return initial
    if (!Number.isInteger(pos) || pos < 0 || !Object.hasOwn(PACE_LABEL, pace)) return initial
    if (stage === 'listen' && pos < (sheet?.words.length ?? 50)) return { stage, pos, pace }
    if (stage === (id === DEMO_ID ? 'result' : 'photos') && (!sheet || pos === sheet.words.length)) return { stage, pos, pace }
  } catch { /* device storage unavailable or corrupt */ }
  return initial
}

export function loadDemoState(): Progress {
  const { student, home } = useSession.getState()
  return readProgress(student?.id ?? '', DEMO_ID, undefined, home?.currentBookId ?? undefined)
}

/** Never persist a photo, a grade or a teacher comment on a shared device. */
export function writeProgress(student: string, sheet: Sheet, next: Progress | null) {
  const key = progressKey(student, sheet.id, sheet.practiceBook)
  try {
    if (!next || next.stage === 'start') localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify({ ...next, order: orderKey(sheet) }))
  } catch { /* in-memory progress still works for this visit */ }
}
