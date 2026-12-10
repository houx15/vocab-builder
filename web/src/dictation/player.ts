/**
 * The 听写 reading loop (docs/dictation-design.md §4.2), free of React so it can be unit-tested
 * with fake timers and a fake `play`.
 *
 * For each word: short lead-in → word → (homophone: example sentence) → pause → word again →
 * countdown of `gapMs` → next word. Pause stops the audio; resuming a word that was still being
 * read reads it again from the start, resuming during the countdown continues the countdown.
 */

export type PlayerMode = 'reading' | 'waiting' | 'paused' | 'done'

export interface PlayerItem { audio: string; sentenceAudio?: string | null; homophone?: boolean }

export interface PlayerSnapshot { pos: number; mode: PlayerMode; remainingMs: number; gapMs: number; replays: number[] }

export interface PlayerDeps {
  play: (url: string) => Promise<void>
  stop: () => void
  sleep: (ms: number) => Promise<void>
  now: () => number
  setInterval: (fn: () => void, ms: number) => unknown
  clearInterval: (id: unknown) => void
}

export const LEAD_IN_MS = 500
export const BETWEEN_READINGS_MS = 2000
export const AROUND_SENTENCE_MS = 900
const TICK_MS = 100

export class DictationPlayer {
  private token = 0
  private timer: unknown = null
  private deadline = 0
  private pausedFrom: PlayerMode = 'reading'
  private pausedRemaining = 0
  private snap: PlayerSnapshot

  private readonly items: PlayerItem[]
  private readonly deps: PlayerDeps
  private readonly onChange: (s: PlayerSnapshot) => void
  private readonly onDone: () => void
  private readonly replayLimit: number | null

  constructor(items: PlayerItem[], start: { pos: number; gapMs: number }, deps: PlayerDeps, onChange: (s: PlayerSnapshot) => void, onDone: () => void, replayLimit: number | null = null) {
    this.items = items
    this.deps = deps
    this.onChange = onChange
    this.onDone = onDone
    this.replayLimit = replayLimit
    this.snap = { pos: Math.min(start.pos, items.length - 1), mode: 'reading', remainingMs: start.gapMs, gapMs: start.gapMs, replays: items.map(() => 0) }
  }

  get state(): PlayerSnapshot { return this.snap }

  start(): void { void this.read(this.snap.pos) }

  pause(): void {
    if (this.snap.mode === 'paused' || this.snap.mode === 'done') return
    this.pausedFrom = this.snap.mode
    this.pausedRemaining = Math.max(0, this.deadline - this.deps.now())
    this.cancel()
    this.set({ mode: 'paused' })
  }

  resume(): void {
    if (this.snap.mode !== 'paused') return
    if (this.pausedFrom === 'waiting' && this.pausedRemaining > 0) this.wait(this.pausedRemaining)
    else void this.read(this.snap.pos)
  }

  canReplay(): boolean {
    return this.snap.mode !== 'done' && (this.replayLimit == null || this.snap.replays[this.snap.pos] < this.replayLimit)
  }

  replay(): void {
    if (!this.canReplay()) return
    const replays = [...this.snap.replays]
    replays[this.snap.pos]++
    this.set({ replays })
    void this.read(this.snap.pos)
  }

  next(): void {
    if (this.snap.mode === 'done') return
    this.cancel()
    const pos = this.snap.pos + 1
    if (pos >= this.items.length) {
      this.set({ mode: 'done' })
      this.onDone()
      return
    }
    this.set({ pos })
    void this.read(pos)
  }

  /** New gap for the coming words; a running countdown is cut to it if it is longer. */
  setGap(gapMs: number): void {
    this.set({ gapMs })
    if (this.snap.mode === 'waiting') this.wait(Math.min(this.deadline - this.deps.now(), gapMs))
    if (this.snap.mode === 'paused' && this.pausedFrom === 'waiting') this.pausedRemaining = Math.min(this.pausedRemaining, gapMs)
  }

  dispose(): void { this.cancel() }

  // ---------------------------------------------------------------- internals

  private set(patch: Partial<PlayerSnapshot>): void {
    this.snap = { ...this.snap, ...patch }
    this.onChange(this.snap)
  }

  private cancel(): void {
    this.token++
    if (this.timer != null) this.deps.clearInterval(this.timer)
    this.timer = null
    this.deps.stop()
  }

  private async read(pos: number): Promise<void> {
    this.cancel()
    const token = this.token
    const alive = () => token === this.token
    this.set({ mode: 'reading', remainingMs: this.snap.gapMs })
    const it = this.items[pos]
    const steps: Array<() => Promise<void>> = [() => this.deps.sleep(LEAD_IN_MS), () => this.deps.play(it.audio)]
    if (it.homophone && it.sentenceAudio) {
      const s = it.sentenceAudio
      steps.push(() => this.deps.sleep(AROUND_SENTENCE_MS), () => this.deps.play(s))
    }
    steps.push(() => this.deps.sleep(BETWEEN_READINGS_MS), () => this.deps.play(it.audio))
    for (const step of steps) {
      await step()
      if (!alive()) return
    }
    this.wait(this.snap.gapMs)
  }

  private wait(ms: number): void {
    if (this.timer != null) this.deps.clearInterval(this.timer)
    this.deadline = this.deps.now() + ms
    this.set({ mode: 'waiting', remainingMs: ms })
    this.timer = this.deps.setInterval(() => {
      const left = this.deadline - this.deps.now()
      if (left <= 0) this.next()
      else this.set({ remainingMs: left })
    }, TICK_MS)
  }
}
