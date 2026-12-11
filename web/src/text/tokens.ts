import { wordById, type Pack, type Sentence, type Text } from '../lib/content'

/** One whitespace-separated piece of a sentence, with punctuation split off the word core. */
export interface Token {
  /** index within the sentence */
  i: number
  raw: string
  lead: string
  core: string
  trail: string
  /** ID of the target word or phrase this token matches, else null. */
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

const normalise = (text: string) => text.toLowerCase().replaceAll('’', "'")

function matchesForm(core: string, target: string): boolean {
  const stem = target.endsWith('e') ? target.slice(0, -1) : target
  return [target, target + 's', target + 'es', stem + 'ing', stem + 'ed'].includes(core)
}

export function tokensFor(pack: Pack, s: Sentence, groupPhrases = true): Token[] {
  const hit = groupPhrases ? cache.get(s) : undefined
  if (hit) return hit
  const targets = s.targetWordIds.flatMap((id) => {
    const word = wordById(pack, id)
    if (!word) return []
    return [word.text, ...(word.inflectedForms ?? [])].map((form, i) => ({
      id,
      parts: normalise(form).split(/\s+/),
      allowSuffix: i === 0,
    }))
  }).sort((a, b) => b.parts.length - a.parts.length)
  let j = 0 // wordTimings are given per spoken word, in order
  const out = sentencePieces(s.text).map((raw, i): Token => {
    const { lead, core, trail } = splitRaw(raw)
    let timing: Token['timing'] = null
    if (core && j < s.wordTimings.length) {
      const wt = s.wordTimings[j++]
      timing = { startMs: wt.startMs, endMs: wt.endMs }
    }
    return { i, raw, lead, core, trail, wordId: null, timing }
  })
  if (!groupPhrases) return out

  const grouped: Token[] = []
  for (let i = 0; i < out.length;) {
    const first = out[i]
    const target = first.core && targets.find(({ parts, allowSuffix }) =>
      parts.every((part, offset) => {
        const token = out[i + offset]
        if (!token || (offset > 0 && token.lead)) return false
        if (offset === parts.length - 1) {
          const core = normalise(token.core)
          return allowSuffix ? matchesForm(core, part) : core === part
        }
        return !token.trail && normalise(token.core) === part
      }),
    )
    if (!target) {
      grouped.push(first)
      i++
      continue
    }
    const phrase = out.slice(i, i + target.parts.length)
    const last = phrase[phrase.length - 1]
    grouped.push({
      ...first,
      raw: phrase.map((token) => token.raw).join(' '),
      core: phrase.map((token) => token.core).join(' '),
      trail: last.trail,
      wordId: target.id,
      timing: first.timing && last.timing ? { startMs: first.timing.startMs, endMs: last.timing.endMs } : null,
    })
    i += phrase.length
  }
  cache.set(s, grouped)
  return grouped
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
