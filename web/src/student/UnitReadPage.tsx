import { usePageTakes } from '../preview/takes'
import { ReadAlong, ReadingCount } from '../preview/ReadAlong'
import { usePupilBack } from './pupilBack'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { Icon } from '../components/Icon'
import { Button } from '../components/ui'
import { play, sfx, stopAudio } from '../lib/audio'
import { assetUrl, loadPack, type Pack } from '../lib/content'
import { useSession } from '../lib/session'
import { effectiveMood, isSproutKind, stageFromLeaves, type SproutMood } from '../lib/sprout'
import {
  claimWateringOnce,
  computeGainedWords,
  preloadWateringAssets,
  syncGardenAfterEndWatering,
} from '../lib/watering'
import { useReadingProgress } from '../preview/readingProgress'
import { StudentShell } from './StudentShell'
import { WateringMoment } from './WateringMoment'

interface ReadItem {
  id: string
  en: string
  zh: string
  audio?: string
  dialogue?: string
  speaker?: string
}

export interface UnitReadViewProps {
  mode: 'pupil' | 'teacher'
  pack: Pack
  taskId?: string | null
  returnTo?: string
  onBack?: () => void
}

/**
 * Shared sentence point-and-read view used directly by BOTH pupil (`UnitReadPage`)
 * and teacher (`ContentPage`) for units without scanned textbook page images.
 * In `mode="teacher"`, plays audio only with zero progress/storage/API writes and marks only `预览`.
 */
export function UnitReadView({ mode, pack, taskId = null, returnTo = '/home', onBack }: UnitReadViewProps) {
  const isTeacher = mode === 'teacher'
  const [failures, setFailures] = useState<Record<string, number>>({})
  const takes = usePageTakes(JSON.stringify([pack.unit.id, taskId]))
  const [micActive, setMicActive] = useState(false)
  const [repeat, setRepeat] = useState('')
  const [playingId, setPlayingId] = useState<string | null>(null)
  const [finishing, setFinishing] = useState(false)
  const [completed, setCompleted] = useState(false)
  const [syncWarn, setSyncWarn] = useState(false)
  const [earlyPrompt, setEarlyPrompt] = useState<string | null>(null)
  const [highlightId, setHighlightId] = useState<string | null>(null)
  const [wateringInfo, setWateringInfo] = useState<{ play: boolean; prevMood: SproutMood; gained: number } | null>(null)
  const itemRefs = useRef<Record<string, HTMLButtonElement | null>>({})
  const garden = useSession((s) => s.garden)
  const studentId = useSession((s) => s.student?.id)

  useEffect(() => {
    if (!isTeacher) {
      const g = useSession.getState().garden
      preloadWateringAssets(isSproutKind(g?.sproutKind) ? g.sproutKind : 'sprout2', g ? stageFromLeaves(g.leaves) : 0)
    }
    return () => stopAudio()
  }, [pack.unit.id, isTeacher])

  const items: ReadItem[] = useMemo(() => {
    const fromTexts: ReadItem[] = []
    for (const t of pack.texts ?? []) {
      for (const s of t.sentences ?? []) {
        fromTexts.push({
          id: `${t.id}:${s.id}`,
          dialogue: t.kind === 'dialogue' ? t.id : undefined,
          en: s.text,
          zh: s.zh,
          audio: s.audio,
          speaker: s.speaker ?? undefined,
        })
      }
    }
    if (fromTexts.length > 0) return fromTexts
    return pack.words.map((w) => ({
      id: w.id,
      en: w.text,
      zh: w.zh,
      audio: w.audio,
    }))
  }, [pack])

  const progress = useReadingProgress(isTeacher ? null : pack.unit.id, items.map((it) => it.id), isTeacher ? null : taskId, !taskId)
  const listened = progress.done
  const allHeard = items.length > 0 && listened.size >= items.length
  const remaining = Math.max(0, items.length - listened.size)

  const hear = async (item: ReadItem) => {
    if (micActive) return
    setRepeat('')
    stopAudio()
    setPlayingId(item.id)
    setEarlyPrompt(null)
    setHighlightId(null)
    const onFailure = () => setFailures((f) => ({ ...f, [item.id]: (f[item.id] ?? 0) + 1 }))
    if (!item.audio) onFailure()
    else {
      try {
        await play(assetUrl(item.audio), {
          onStart: isTeacher ? undefined : () => { progress.markDone([item.id]); setRepeat(item.id) },
          onFailure,
        })
      } catch {
        onFailure()
      }
    }
    setPlayingId((cur) => (cur === item.id ? null : cur))
  }

  const finishReading = async () => {
    if (isTeacher || finishing) return
    if (!allHeard) {
      const firstUnheard = items.find((it) => !listened.has(it.id))
      setEarlyPrompt(`还有 ${remaining} 句没听完。`)
      if (firstUnheard) {
        setHighlightId(firstUnheard.id)
        itemRefs.current[firstUnheard.id]?.scrollIntoView?.({ behavior: 'smooth', block: 'center' })
        itemRefs.current[firstUnheard.id]?.focus?.()
      }
      return
    }
    stopAudio()
    setFinishing(true)
    setEarlyPrompt(null)
    const beforeGarden = useSession.getState().garden
    const prevMood = effectiveMood(beforeGarden)
    const prevLeaves = beforeGarden?.leaves
    const eventKey = `read:${pack.unit.id}:${taskId ?? 'self'}`
    if (!taskId && progress.saved) {
      const shouldPlay = claimWateringOnce(studentId, eventKey)
      setWateringInfo({ play: shouldPlay, prevMood, gained: 0 })
      if (shouldPlay) {
        useSession.getState().markGardenWell()
        syncGardenAfterEndWatering(studentId, useSession.getState().garden, 0)
      }
      setCompleted(true)
      setFinishing(false)
      setSyncWarn(false)
      sfx('win')
      return
    }
    const result = await progress.finish()
    setFinishing(false)
    if (!result || result.error || (!result.confirmed && result.volatile)) {
      setEarlyPrompt(result?.error?.message ?? null)
      return
    }
    const shouldPlay = claimWateringOnce(studentId, eventKey)
    setWateringInfo({ play: shouldPlay, prevMood, gained: 0 })
    if (shouldPlay) {
      useSession.getState().markGardenWell()
      syncGardenAfterEndWatering(studentId, useSession.getState().garden, 0)
    }
    if (result.confirmed) {
      void useSession.getState().loadGarden().then((g) => {
        if (!g) return
        const gained = computeGainedWords(prevLeaves, g.leaves)
        setWateringInfo((cur) => (cur ? { ...cur, gained } : cur))
        if (shouldPlay) {
          useSession.getState().markGardenWell()
          syncGardenAfterEndWatering(studentId, g, gained)
        }
      })
    }
    setCompleted(true)
    setSyncWarn(!result.confirmed)
    sfx('win')
  }

  if (!isTeacher && !progress.ready) {
    return (
      <p role="status" className="py-8 text-sm text-[var(--ink-soft)]">
        正在打开点读…
      </p>
    )
  }

  if (!isTeacher && completed) {
    return (
      <section className="mx-auto max-w-md rounded-3xl border border-[var(--line)] bg-card p-7 text-center shadow-sm">
        <div className="mb-3 flex justify-center">
          <WateringMoment
            kind={isSproutKind(garden?.sproutKind) ? garden.sproutKind : 'sprout2'}
            stage={stageFromLeaves(garden?.leaves ?? 0)}
            fromMood={wateringInfo?.prevMood ?? 'well'}
            gained={wateringInfo?.gained ?? 0}
            play={wateringInfo?.play ?? false}
            mode="complete"
          />
        </div>
        <h1 id="unit-read-title" className="font-display text-2xl font-bold text-ink">
          点读完成！
        </h1>
        <p className="mt-1.5 text-sm text-[var(--ink-soft)]">{pack.unit.title} 已经全部读完一遍啦。</p>
        {syncWarn && (
          <p role="status" className="mt-2 rounded-xl bg-[#fbf1d8] px-3 py-2 text-xs font-semibold text-[#8a6116]">
            已保存在本机，联网后会自动交上。
          </p>
        )}
        <div className="mt-5 flex justify-center gap-3">
          <Button
            tone="white"
            onClick={() => {
              progress.restart()
              setCompleted(false)
            }}
          >
            再听一遍
          </Button>
          <Button tone="grass" onClick={onBack}>
            {returnTo === '/home' ? '回到任务' : '返回单元'}
          </Button>
        </div>
      </section>
    )
  }

  return (
    <div data-component="unit-read-view" data-mode={mode}>
      <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 id="unit-read-title" className="font-display text-[20px] font-bold text-ink">
          {pack.unit.title} · 点读
        </h2>
        {isTeacher ? (
          <span className="rounded-full bg-[#f0ece0] px-2.5 py-0.5 text-[11.5px] font-semibold text-[var(--ink-muted)]">
            预览
          </span>
        ) : (
          <div className="text-xs font-semibold text-[var(--ink-soft)] tabular-nums">
            <ReadingCount heard={listened.size} total={items.length} silent={!!progress.silent.size}
              marks={items.map(i => progress.mark(i.id))} />
          </div>
        )}
      </header>

      <ol className="flex flex-col gap-2.5">
        {items.map((item, idx) => {
          const heard = !isTeacher && listened.has(item.id)
          const mark = heard && progress.mark(item.id)
          const active = playingId === item.id
          const highlighted = highlightId === item.id
          return (
            <li
              key={item.id}
              className={`rounded-2xl border transition-colors ${
                active
                  ? 'border-[var(--brand)] bg-[#ebf4e5]'
                  : highlighted
                    ? 'border-[#d46b4b] bg-[#fdf4ef] ring-2 ring-[#d46b4b]/25'
                    : heard
                      ? 'border-[#d3e2c8] bg-[#f7faf3]'
                      : 'border-[var(--line)] bg-card hover:border-[#c2d2b8]'
              }`}
            >
              <button
                ref={(el) => {
                  itemRefs.current[item.id] = el
                }}
                type="button"
                data-read-item={item.id}
                data-heard={heard ? '1' : '0'}
                onClick={() => void hear(item)}
                className="flex w-full items-center gap-3 rounded-2xl p-4 text-left"
              >
                <span
                  className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${
                    active
                      ? 'bg-[var(--brand)] text-[#fffdf8]'
                      : heard
                        ? 'bg-[#e3f1dc] text-[var(--brand)]'
                        : 'bg-[var(--bg-deep)] text-[var(--ink-soft)]'
                  }`}
                >
                  <Icon name={heard && !active ? 'check' : 'speaker'} size={18} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <span className="text-xs font-bold text-[var(--ink-muted)] tabular-nums">{idx + 1}.</span>
                    {item.speaker && <span className="text-xs font-bold text-[var(--brand)]">{item.speaker}:</span>}
                    <span className="font-word text-[17px] font-bold text-ink">{item.en}</span>
                  </div>
                  <div className="mt-0.5 pl-5 text-xs text-[var(--ink-soft)]">{item.zh}</div>
                </div>
                {mark && <span className="read-mark" aria-label={mark === 'voice' ? '已跟读' : '已标记'}>
                  <Icon name={mark === 'voice' ? 'mic' : 'check-circle'} size={16} />
                </span>}
              </button>
              {!isTeacher && heard && repeat === item.id && !playingId && <div className="px-4 pb-3 sm:pl-[68px]">
                <ReadAlong key={item.id} id={item.id} takes={takes}
                  onNext={item.dialogue && items[idx + 1]?.dialogue === item.dialogue ? () => {
                    itemRefs.current[items[idx + 1].id]?.scrollIntoView({ block: 'nearest' })
                    void hear(items[idx + 1])
                  } : undefined}
                  mark={progress.mark(item.id)} text={item.en} onBeforeRecord={stopAudio} onRecording={setMicActive}
                  onDone={ms => { if (mark !== 'voice') progress.aloud(item.id, items.length, ms) }} />
              </div>}
              {!heard && failures[item.id] > 0 && (
                <div role="alert" className="flex flex-wrap items-center gap-2 px-4 pb-3 text-xs text-[var(--ink-soft)] sm:pl-[68px]">
                  <span>音频暂时无法播放。</span>
                  <button type="button" className="pupil-note-btn secondary" onClick={() => void hear(item)}>
                    重试
                  </button>
                  {!isTeacher && failures[item.id] >= 2 && (
                    <button
                      type="button"
                      className="pupil-note-btn secondary"
                      onClick={() => progress.markDone([item.id], true)}
                    >
                      无声读完
                    </button>
                  )}
                </div>
              )}
              {!isTeacher && progress.silent.has(item.id) && (
                <small className="block pb-3 pl-[68px] text-[var(--ink-soft)]">无声读完</small>
              )}
            </li>
          )
        })}
      </ol>

      {!isTeacher && (
        <div className="mt-6 flex flex-col items-center gap-2.5">
          {earlyPrompt && (
            <p
              role="status"
              className="rounded-xl border border-[#e7c7b7] bg-[#fdf4ef] px-4 py-2 text-xs font-semibold text-[var(--terra-ink)]"
            >
              {earlyPrompt}
            </p>
          )}
          <Button
            tone={allHeard ? 'grass' : 'white'}
            size="lg"
            disabled={finishing}
            onClick={() => void finishReading()}
          >
            {finishing ? '正在记录…' : allHeard ? '完成本单元点读' : `还有 ${remaining} 句未听 · 完成点读`}
          </Button>
        </div>
      )}
    </div>
  )
}

/**
 * Pupil point-and-read route (`/read/:unitId`) for units without scanned textbook page images.
 */
export function UnitReadPage() {
  const { unitId = '' } = useParams()
  const [params] = useSearchParams()
  const taskId = params.get('task')

  const [pack, setPack] = useState<Pack | null>(null)
  const { back, to: returnTo } = usePupilBack(!taskId && pack ? `/books/${pack.book.id}/units/${unitId}` : '/home')
  const [loadErr, setLoadErr] = useState(false)

  useEffect(() => {
    let live = true
    void loadPack(unitId).then(
      (p) => {
        if (live) {
          setPack(p)
          setLoadErr(false)
        }
      },
      () => {
        if (live) setLoadErr(true)
      },
    )
    return () => {
      live = false
      stopAudio()
    }
  }, [unitId])

  return (
    <StudentShell>
      <main className="self-study-page" aria-labelledby="unit-read-title">
        <button
          type="button"
          onClick={() => {
            stopAudio()
            back()
          }}
          className="mb-3 inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--brand)] hover:underline"
        >
          <Icon name="arrow-left" size={16} />
          返回
        </button>

        {loadErr ? (
          <p role="alert" className="rounded-2xl bg-[var(--terra-soft)] p-5 text-sm font-semibold text-[var(--terra-ink)]">
            点读内容加载失败，请检查网络后重试。
          </p>
        ) : !pack ? (
          <p role="status" className="py-8 text-sm text-[var(--ink-soft)]">
            正在打开点读…
          </p>
        ) : (
          <UnitReadView mode="pupil" pack={pack} taskId={taskId} returnTo={returnTo} onBack={back} />
        )}
      </main>
    </StudentShell>
  )
}
