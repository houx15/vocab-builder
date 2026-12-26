import { usePupilBack } from './pupilBack'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { Icon } from '../components/Icon'
import { Mascot } from '../components/Mascot'
import { Button } from '../components/ui'
import { play, sfx, stopAudio } from '../lib/audio'
import { assetUrl, loadPack, type Pack } from '../lib/content'
import { useReadingProgress } from '../preview/readingProgress'
import { StudentShell } from './StudentShell'

interface ReadItem {
  id: string
  en: string
  zh: string
  audio?: string
  speaker?: string
}

/**
 * Point-and-read page (`/read/:unitId`) for units without scanned textbook page images.
 * - A task is its own round (?task=<id>): previously read units open fresh for the new task.
 * - Reading finishes ONLY once every sentence/item has been heard (never allows reporting 0).
 * - Single finish button sits naturally at the bottom of the list; tapping early kindly asks
 *   the child to hear the remaining sentences and highlights the first unheard one.
 * - Completion and cursor share one durable event.
 */
export function UnitReadPage() {
  const { unitId = '' } = useParams()
  const [params] = useSearchParams()
  const taskId = params.get('task')

  const [pack, setPack] = useState<Pack | null>(null)
  const { back, to: returnTo } = usePupilBack(!taskId && pack ? `/books/${pack.book.id}/units/${unitId}` : '/home')
  const [loadErr, setLoadErr] = useState(false)
  const [failures, setFailures] = useState<Record<string, number>>({})
  const [playingId, setPlayingId] = useState<string | null>(null)
  const [finishing, setFinishing] = useState(false)
  const [completed, setCompleted] = useState(false)
  const [syncWarn, setSyncWarn] = useState(false)
  const [earlyPrompt, setEarlyPrompt] = useState<string | null>(null)
  const [highlightId, setHighlightId] = useState<string | null>(null)
  const itemRefs = useRef<Record<string, HTMLButtonElement | null>>({})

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

  const items: ReadItem[] = useMemo(() => {
    if (!pack) return []
    const fromTexts: ReadItem[] = []
    for (const t of pack.texts ?? []) {
      for (const s of t.sentences ?? []) {
        fromTexts.push({
          id: `${t.id}:${s.id}`,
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

  const progress = useReadingProgress(unitId, items.map(it => it.id), taskId, !taskId)
  const listened = progress.done
  const allHeard = items.length > 0 && listened.size >= items.length
  const remaining = Math.max(0, items.length - listened.size)

  const hear = async (item: ReadItem) => {
    stopAudio()
    setPlayingId(item.id)
    setEarlyPrompt(null)
    setHighlightId(null)
    const onFailure = () => setFailures(f => ({ ...f, [item.id]: (f[item.id] ?? 0) + 1 }))
    if (!item.audio) onFailure()
    else {
      try { await play(assetUrl(item.audio), { onStart: () => progress.markDone([item.id]), onFailure }) }
      catch { onFailure() }
    }
    setPlayingId((cur) => (cur === item.id ? null : cur))
  }

  const finishReading = async () => {
    if (finishing) return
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
    if (!taskId && progress.saved) {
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
    setCompleted(true)
    setSyncWarn(!result.confirmed)
    sfx('win')
  }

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
        ) : !pack || !progress.ready ? (
          <p role="status" className="py-8 text-sm text-[var(--ink-soft)]">
            正在打开点读…
          </p>
        ) : completed ? (
          <section className="mx-auto max-w-md rounded-3xl border border-[var(--line)] bg-card p-7 text-center shadow-sm">
            <div className="mb-3 flex justify-center">
              <Mascot size={136} mood="happy" />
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
              <Button tone="grass" onClick={back}>
                {returnTo === '/home' ? '回到任务' : '返回单元'}
              </Button>
            </div>
          </section>
        ) : (
          <>
            <header className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
              <h1 id="unit-read-title" className="font-display text-[22px] font-bold text-ink">
                {pack.unit.title} · 点读
              </h1>
              <div className="text-xs font-semibold text-[var(--ink-soft)] tabular-nums">
                {progress.silent.size ? '已读' : '已听'} {listened.size} / {items.length}
              </div>
            </header>

            <ol className="flex flex-col gap-2.5">
              {items.map((item, idx) => {
                const heard = listened.has(item.id)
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
                    </button>
                    {!heard && failures[item.id] > 0 && (
                      <div role="alert" className="flex flex-wrap items-center gap-2 px-4 pb-3 text-xs text-[var(--ink-soft)] sm:pl-[68px]">
                        <span>音频暂时无法播放。</span>
                        <button type="button" className="pupil-note-btn secondary" onClick={() => void hear(item)}>重试</button>
                        {failures[item.id] >= 2 && (
                          <button type="button" className="pupil-note-btn secondary" onClick={() => progress.markDone([item.id], true)}>无声读完</button>
                        )}
                      </div>
                    )}
                    {progress.silent.has(item.id) && <small className="block pb-3 pl-[68px] text-[var(--ink-soft)]">无声读完</small>}
                  </li>
                )
              })}
            </ol>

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
          </>
        )}
      </main>
    </StudentShell>
  )
}
