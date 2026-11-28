import { wordById, type Pack, type Sentence, type Text } from '../lib/content'

/** One whitespace-separated piece of a sentence, with punctuation split off the word core. */
export interface Token {
  /** index within the sentence */
  i: number
  raw: string
  lead: string
  core: string
  trail: string
  /** id of the target word this token matches (case-insensitive equality with word.text), else null */
  wordId: string | null
  timing: { startMs: number; endMs: number } | null
}

const ALNUM = /[A-Za-z0-9]/

export function splitRaw(raw: string): { lead: string; core: string; trail: string } {
  let a = 0
  while (a < raw.length && !ALNUM.test(raw[a])) a++
  let b = raw.length
  while (b > a && !ALNUM.test(raw[b - 1])) b--
  return { lead: raw.slice(0, a), core: raw.slice(a, b), trail: raw.slice(b) }
}

/** Sentence → word tiles, punctuation attached to its word (used by T4 句子排序). */
export function sentencePieces(text: string): string[] {
  return text.split(/\s+/).filter(Boolean)
}

const cache = new WeakMap<Sentence, Token[]>()

export function tokensFor(pack: Pack, s: Sentence): Token[] {
  const hit = cache.get(s)
  if (hit) return hit
  const targets = s.targetWordIds.map((id) => wordById(pack, id)).filter((w) => w !== undefined)
  let j = 0 // wordTimings are given per spoken word, in order
  const out = sentencePieces(s.text).map((raw, i): Token => {
    const { lead, core, trail } = splitRaw(raw)
    const lc = core.toLowerCase()
    const w = core ? targets.find((t) => t.text.toLowerCase() === lc) : undefined
    let timing: Token['timing'] = null
    if (core && j < s.wordTimings.length) {
      const wt = s.wordTimings[j++]
      timing = { startMs: wt.startMs, endMs: wt.endMs }
    }
    return { i, raw, lead, core, trail, wordId: w?.id ?? null, timing }
  })
  cache.set(s, out)
  return out
}

export const SPEAKER_BG = ['bg-sky', 'bg-coral', 'bg-grape', 'bg-teal'] as const
export const SPEAKER_TINT = ['bg-sky/20', 'bg-coral/15', 'bg-grape/15', 'bg-teal/15'] as const

export function speakerOf(text: Text, s: Sentence): string {
  return s.speaker ?? text.speakers[0] ?? ''
}

export function speakerIndex(text: Text, name: string): number {
  return Math.max(0, text.speakers.indexOf(name)) % SPEAKER_BG.length
}

export const isDialogue = (text: Text) => text.kind === 'dialogue' && text.speakers.length > 0

export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
