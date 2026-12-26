import { useState } from 'react'
import { Icon } from '../components/Icon'
import { Button } from '../components/ui'
import { ApiFailure, type Schemas } from '../lib/api'
import { play } from '../lib/audio'
import { assetUrl, loadPack } from '../lib/content'
import { useSession } from '../lib/session'
import { submitSelfCheck } from './assignment'
import type { Assignment } from './practice'

type Verdict = Schemas['DictationVerdict']

function makeDefaultVerdicts(n: number): Verdict[] {
  return Array.from({ length: n }, () => ({ spelling: 'correct', meaning: 'correct', pos: 'correct' }))
}

/**
 * Child-friendly self-check step for self-study dictation (`d.selfCheck === true`).
 * Defaults each item to correct so an 8-year-old only taps what they missed on paper,
 * then submits POST /me/dictations/{id}/check. If the teacher assigned a dictation task
 * for this unit mid-way, 409 `teacher_marks` hands off seamlessly to PhotoStep.
 */
export function SelfCheckStep({
  d,
  onChecked,
  onHandOffToTeacher,
  onLater,
}: {
  d: Assignment
  onChecked: (result: Assignment) => void
  onHandOffToTeacher: (msg: string) => void
  onLater: () => void
}) {
  const [verdicts, setVerdicts] = useState<Verdict[]>(() => makeDefaultVerdicts(d.words.length))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [playingIdx, setPlayingIdx] = useState<number | null>(null)

  const toggle = (idx: number, field: keyof Verdict) => {
    setVerdicts((prev) =>
      prev.map((v, i) => {
        if (i !== idx) return v
        const nextVal = v[field] === 'correct' ? 'wrong' : 'correct'
        return { ...v, [field]: nextVal }
      }),
    )
  }

  const playWord = async (idx: number) => {
    const item = d.words[idx]
    if (!item) return
    setPlayingIdx(idx)
    try {
      const pack = await loadPack(item.unitId)
      const w = pack.words.find((x) => x.id === item.wordId)
      if (w?.audio) await play(assetUrl(w.audio))
    } catch {
      /* ignore audio error */
    } finally {
      setPlayingIdx(null)
    }
  }

  const correctCount = verdicts.filter(
    (v) => v.spelling === 'correct' && v.meaning === 'correct' && v.pos === 'correct',
  ).length

  const submit = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const res = await submitSelfCheck(d.id, verdicts)
      void useSession.getState().loadGarden()
      void useSession.getState().loadHome()
      onChecked(res)
    } catch (e) {
      if (e instanceof ApiFailure && e.status === 409 && e.body?.code === 'teacher_marks') {
        onHandOffToTeacher('老师刚刚布置了这单元的听写任务，请拍下听写纸交给老师核对。')
        return
      }
      setError(e instanceof ApiFailure ? e.message : '提交没有成功，请检查网络后再试。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="sticker dictation-card" aria-labelledby="self-check-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 id="self-check-title" className="font-display text-2xl font-bold text-ink">
            对照答案自己批改
          </h1>
          <p className="mt-0.5 text-sm text-[var(--ink-soft)]">
            默认全对，写错或没写出来的项目点一下标红，提交后计入今天的学习。
          </p>
        </div>
        <span className="rounded-full bg-[#e7f2e2] px-3 py-1 text-sm font-bold text-[var(--brand)] tabular-nums">
          全对 {correctCount} / {d.words.length}
        </span>
      </div>

      {error && (
        <p role="alert" className="entry-error mt-3">
          {error}
        </p>
      )}

      <ol className="mt-4 divide-y divide-[#efe8d8] rounded-2xl border border-[var(--line)] bg-[#fcfaf4]">
        {d.words.map((w, idx) => {
          const v = verdicts[idx]
          return (
            <li key={`${w.wordId}-${idx}`} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[var(--bg-deep)] text-xs font-bold text-[var(--ink-soft)] tabular-nums">
                  {idx + 1}
                </span>
                <button
                  type="button"
                  onClick={() => void playWord(idx)}
                  aria-label={`听 ${w.text} 读音`}
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#e8f1e2] text-[var(--brand)] hover:brightness-95"
                >
                  <Icon name="speaker" size={15} className={playingIdx === idx ? 'animate-pulse' : ''} />
                </button>
                <div className="min-w-0">
                  <div className="font-word text-[17px] font-bold text-ink">{w.text}</div>
                  <div className="text-xs text-[var(--ink-soft)]">
                    <span className="mr-1.5 font-word font-semibold">{w.pos}</span>
                    <span>{w.zh}</span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={`第 ${idx + 1} 题自查`}>
                {(
                  [
                    ['spelling', '拼写'],
                    ['meaning', '中文'],
                    ['pos', '词性'],
                  ] as const
                ).map(([field, label]) => {
                  const ok = v[field] === 'correct'
                  return (
                    <button
                      key={field}
                      type="button"
                      aria-pressed={!ok}
                      onClick={() => toggle(idx, field)}
                      className={`inline-flex h-8 items-center gap-1 rounded-full border px-3 text-xs font-bold transition-colors ${
                        ok
                          ? 'border-[#c6dabf] bg-[#eaf4e5] text-[var(--brand)]'
                          : 'border-[#e4b9ab] bg-[#fcebe5] text-[var(--terra-ink)]'
                      }`}
                    >
                      <Icon name={ok ? 'check' : 'no'} size={13} />
                      <span>{ok ? `${label}对` : `${label}错`}</span>
                    </button>
                  )
                })}
              </div>
            </li>
          )
        })}
      </ol>

      <div className="dictation-start-actions mt-5">
        <Button tone="white" disabled={busy} onClick={onLater}>
          稍后再批
        </Button>
        <Button tone="grass" size="lg" disabled={busy} onClick={() => void submit()}>
          {busy ? '正在提交…' : '完成自查并收叶子'}
        </Button>
      </div>
    </section>
  )
}
