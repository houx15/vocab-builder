/**
 * Front-end shapes of server data. In Phase B these come from the generated
 * OpenAPI client (src/gen/api.ts); the prototype fills them from src/mock.
 */

/** Learning parameters delivered by GET /me/home (spec 14 — never hard-coded in UI code). */
export interface LearningConfig {
  groupSize: number
  blankRounds: number
  personalBlankThreshold: number
  personalBlankMinAttempts: number
  assembleExtraBlocks: number
  relearnStages: ('S2' | 'S3' | 'S5')[]
  attemptsFlushCount: number
}

export interface StatCell {
  attempts: number
  errors: number
}

/** Recent per-grapheme / per-block-type error stats for personalised blanking (spec 4.4). */
export interface ErrorStats {
  byGrapheme: Record<string, StatCell>
  byType: Record<string, StatCell>
}

export type AttemptContext = 'learn' | 'group_quiz' | 'unit_quiz' | 'review' | 'relearn'
export type Activity =
  | 'S1_view' | 'S2_tap' | 'S3_blank' | 'S4_assemble' | 'S5_spell' | 'S6_discriminate'
  | 'FLASHCARD_self' | 'MC_listen_spelling' | 'MC_meaning_word' | 'MC_word_meaning'
  | 'T1_find' | 'T2_view' | 'T3_listen' | 'T4_order' | 'T4_cloze' | 'T4_roleplay'

export interface Attempt {
  id: string
  wordId: string | null
  unitId: string
  context: AttemptContext
  activity: Activity
  correct: boolean
  hintsUsed: number
  errorBlockIndex?: number | null
  errorGrapheme?: string | null
  answer?: string | null
  responseMs?: number | null
  clientTs: string
}

export type WordStatus = 'not_started' | 'learning' | 'mastered' | 'dormant' | 'graduated'
