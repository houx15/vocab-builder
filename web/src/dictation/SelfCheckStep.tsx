import { useEffect, useState } from 'react'
import { Icon } from '../components/Icon'
import { Button } from '../components/ui'
import { ApiFailure, type Schemas } from '../lib/api'
import { play } from '../lib/audio'
import { assetUrl, loadPack } from '../lib/content'
import { clearCheckDraft, enqueueDictationCheck, loadCheckDraft, saveCheckDraft } from '../lib/outbox'
import { useSession } from '../lib/session'
import { submitSelfCheck } from './assignment'
import type { Assignment } from './practice'

type Verdict = Schemas['DictationVerdict']

function makeDefaultVerdicts(n: number): Verdict[] {
  return Array.from({ length: n }, () => ({ spelling: 'correct', meaning: 'correct', pos: 'correct' }))
}

/**
 * Child-friendly self-check step for self-study dictation (`d.selfCheck === true`).
 * Persists every toggle to IndexedDB draft immediately so leaving or going offline never loses marks,
 * and queues submissions in the unified outbox when offline/5xx/401.
 */
export function SelfCheckStep({
  d,
  onChecked,
  onHandOffToTeacher,
  onLater,
  onQueuedOffline,
}: {
  d: Assignment
  onChecked: (result: Assignment) => void
  onHandOffToTeacher: (msg: string) => void
  onLater: () => void
  onQueuedOffline?: () => void
}) {
  const [verdicts, setVerdicts] = useState<Verdict[]>(() => makeDefaultVerdicts(d.words.length))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [playingIdx, setPlayingIdx] = useState<number | null>(null)

  useEffect(() => {
    let alive = true
    void loadCheckDraft(d.studentId, d.id).then((saved) => {
      if (alive && saved && saved.length === d.words.length) {
        setVerdicts(saved)
      }
    })
    return () => {
      alive = false
    }
  }, [d.studentId, d.id, d.words.length])

  const toggle = (idx: number, field: keyof Verdict) => {
    setVerdicts((prev) => {
      const next = prev.map((v, i) => {
        if (i !== idx) return v
        const nextVal = v[field] === 'correct' ? 'wrong' : 'correct'
        return { ...v, [field]: nextVal }
      })
      void saveCheckDraft(d.studentId, d.id, next)
      return next
    })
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
      await clearCheckDraft(d.studentId, d.id)
      void useSession.getState().loadGarden()
      void useSession.getState().loadHome()
      onChecked(res)
    } catch (e) {
      if (e instanceof ApiFailure && e.status === 409 && e.body?.code === 'teacher_marks') {
        await clearCheckDraft(d.studentId, d.id)
        onHandOffToTeacher('老师刚刚布置了这单元的听写任务，请拍下听写纸交给老师核对。')
        return
      }
      // Offline / 5xx / 401 -> persist in unified outbox so self-marks wait safely until server confirms!
      if (!(e instanceof ApiFailure) || e.status === 0 || e.status === 401 || e.status >= 500) {
        await enqueueDictationCheck(d.id, verdicts)
        await clearCheckDraft(d.studentId, d.id)
        if (onQueuedOffline) onQueuedOffline()
        else setError('已保存在本机，联网后会自动交上并收叶子。')
        return
      }
      setError(e.message)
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
            默认全对，写错或没写出来的项目点一下标红，勾好的记录会自动保存在本机。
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
