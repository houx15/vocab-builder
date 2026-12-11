import { exampleOf, loadIndex, loadPack, assetUrl, type Pack, type Word } from '../lib/content'
import { scoreDictation } from './grade'

/**
 * LAYOUT ROUND ONLY (docs/dictation-design.md §10 step 2): no dictation API exists yet. A demo
 * dictation is built from the student's real content (first units of the catalog) so the audio
 * is real; grading is faked. Everything in this file is replaced by API calls in the full build.
 */

export type Pace = 'slow' | 'normal' | 'fast'
export const PACE_GAP_MS: Record<Pace, number> = { slow: 15000, normal: 10000, fast: 6000 }
export const PACE_LABEL: Record<Pace, string> = { slow: '慢', normal: '中', fast: '快' }

export interface DictationWord {
  n: number
  wordId: string
  text: string
  zh: string
  pos: string
  audio: string
  /** example sentence audio, played between two readings for homophones (design §2.3) */
  sentenceAudio: string | null
  homophone: boolean
}

export interface DemoDictation {
  id: string
  title: string
  dueLabel: string
  pace: Pace
  replayLimit: number | null
  words: DictationWord[]
}

export const DEMO_ID = 'demo'
const HOMOPHONES = new Set(['sea', 'see', 'two', 'too', 'right', 'write', 'sun', 'son', 'four', 'for', 'eight', 'ate', 'here', 'hear', 'bye', 'buy', 'by', 'blue', 'blew', 'one', 'won', 'red', 'read', 'new', 'knew', 'flower', 'flour', 'eye', 'meet', 'meat'])

function toItem(pack: Pack, w: Word, n: number): DictationWord {
  const ex = exampleOf(pack, w)
  return {
    n, wordId: w.id, text: w.text, zh: w.zh, pos: w.pos ?? '', audio: assetUrl(w.audio),
    sentenceAudio: ex?.audio ? assetUrl(ex.audio) : null,
    homophone: HOMOPHONES.has(w.text.toLowerCase()),
  }
}

let cached: Promise<DemoDictation> | null = null

/** Up to 12 words from the first units of the student's textbook, deterministic shuffle. */
export function loadDemoDictation(): Promise<DemoDictation> {
  cached ??= (async () => {
    const idx = await loadIndex()
    const words: DictationWord[] = []
    const seen = new Set<string>()
    const packs = await Promise.all(idx.units.slice(0, 3).map((u) => loadPack(u.unit.id)))
    for (const pack of packs) {
      for (const w of pack.words) {
        if (words.length >= 12 || seen.has(w.text.toLowerCase())) continue
        seen.add(w.text.toLowerCase())
        words.push(toItem(pack, w, 0))
      }
      if (words.length >= 12) break
    }
    // fixed "shuffle" so every reload shows the same order
    const order = words.map((w, i) => ({ w, k: (i * 7 + 3) % 11 })).sort((a, b) => a.k - b.k).map((x) => x.w)
    order.forEach((w, i) => (w.n = i + 1))
    return { id: DEMO_ID, title: '12月10日 听写', dueLabel: '截止 12月14日（周日）', pace: 'normal', replayLimit: null, words: order }
  })()
  cached.catch(() => (cached = null))
  return cached
}

// ------------------------------------------------------------------ fake grading result

export type SpellingVerdict = 'correct' | 'wrong' | 'blank' | 'unclear'
export type MeaningVerdict = 'correct' | 'close' | 'wrong' | 'blank'
export type PosVerdict = 'correct' | 'wrong' | 'blank'

export interface GradedItem extends DictationWord {
  readEn: string
  readEnB: string | null
  readPos: string
  readZh: string
  spelling: SpellingVerdict
  meaning: MeaningVerdict
  pos: PosVerdict
  posKey: string
  flag: string | null
  decidedBy: 'auto' | 'teacher'
  replays: number
}

/** Deterministic fake marks: a typical sheet with 2 misspellings, 1 blank, 1 unclear, some lenient 中文. */
export function fakeGrade(words: DictationWord[]): GradedItem[] {
  return words.map((w, i) => {
    const base = { ...w, posKey: w.pos, readEn: w.text, readEnB: null, readPos: w.pos.replace('.', ''), readZh: w.zh.split('；')[0], spelling: 'correct' as SpellingVerdict, meaning: 'correct' as MeaningVerdict, pos: 'correct' as PosVerdict, flag: null as string | null, decidedBy: 'auto' as const, replays: i % 4 === 1 ? 1 : 0 }
    if (i === 2) return { ...base, readEn: misspell(w.text), spelling: 'wrong', replays: 2 }
    if (i === 6) return { ...base, readEn: misspell(w.text, 1), spelling: 'wrong', meaning: 'close', readZh: w.zh.slice(0, 1) }
    if (i === 8) return { ...base, readEn: '', readPos: '', readZh: '', spelling: 'blank', meaning: 'blank', pos: 'blank' }
    if (i === 4) return { ...base, readEn: w.text.replace(/a/, 'd'), readEnB: w.text, spelling: 'unclear', flag: '两次读到的字母不一样' }
    if (i === 5) return { ...base, pos: 'wrong', readPos: 'v' }
    if (i === 9) return { ...base, pos: 'blank', readPos: '' }
    if (i === 10) return { ...base, meaning: 'wrong', readZh: '跳' }
    return base
  })
}

function misspell(t: string, variant = 0): string {
  const swaps: [RegExp, string][] = variant ? [[/ee/, 'ea'], [/ai/, 'ay'], [/e$/, ''], [/(.)\1/, '$1']] : [[/ea/, 'ee'], [/ow/, 'ou'], [/er$/, 'ar'], [/c/, 'k'], [/i/, 'e']]
  for (const [re, to] of swaps) if (re.test(t)) return t.replace(re, to)
  return t.length > 3 ? t.slice(0, -2) + t.slice(-1) : t + 'e'
}

export function scoreOf(items: GradedItem[]) {
  return {
    ...scoreDictation(items.map((x) => x.spelling)),
    meaningRight: items.filter((x) => x.meaning === 'correct').length,
    posRight: items.filter((x) => x.pos === 'correct').length,
  }
}

/** Praise first, one spelling pattern, encouragement; 中文 / 词性 are never called wrong (design §3.4). */
export function fakeComment(items: GradedItem[]): string {
  const s = scoreOf(items)
  const wrong = items.filter((x) => x.spelling === 'wrong' || x.spelling === 'blank')
  const circled = items.some((x) => x.meaning !== 'correct' || x.pos !== 'correct')
  const list = wrong.slice(0, 3).map((x) => x.text).join('、')
  return [
    `${s.correct} 个词拼写正确，中文意思写对了 ${s.meaningRight} 个，词性写对了 ${s.posRight} 个，真棒！`,
    wrong.length ? `${list} 再拼一拼，读一读再写。` : '',
    circled ? '圈出来的地方，再看一看书上的意思和词性。' : '',
    '继续加油！',
  ].join('')
}

// ------------------------------------------------------------------ device state (layout round)

const KEY = 'dictation.demo.v1'
export type DemoStage = 'start' | 'listen' | 'photos' | 'grading' | 'result'
export interface DemoState { stage: DemoStage; pos: number; pace: Pace }

export function loadDemoState(): DemoState {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) return JSON.parse(raw) as DemoState
  } catch { /* private mode */ }
  return { stage: 'start', pos: 0, pace: 'normal' }
}

export function saveDemoState(s: DemoState): void {
  try { localStorage.setItem(KEY, JSON.stringify(s)) } catch { /* private mode */ }
}
