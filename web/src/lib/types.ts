import type { Schemas } from './api'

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

// Attempt shapes come straight from the API contract so the two can never drift.
export type AttemptContext = Schemas['AttemptContext']
export type Activity = Schemas['AttemptActivity']
export type Attempt = Schemas['Attempt']

export type WordStatus = Schemas['WordStatus']
