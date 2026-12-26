import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Icon } from '../components/Icon'
import { Mascot } from '../components/Mascot'
import { Button } from '../components/ui'
import { play, sfx, stopAudio } from '../lib/audio'
import { assetUrl, loadPack, type Pack } from '../lib/content'
import { recordReading } from '../lib/readings'
import { useSession } from '../lib/session'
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
 * Tap each sentence to hear it; finishing records POST /me/readings (idempotent, offline-resilient)
 * so both pupil /home and teacher TaskDetailPage mark `点读` completed.
 */
export function UnitReadPage() {
  const { unitId = '' } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const returnParam = params.get('return') || '/home'
  const returnTo = /^\/(?![/\\])/.test(returnParam) ? returnParam : '/home'

  const [pack, setPack] = useState<Pack | null>(null)
  const [loadErr, setLoadErr] = useState(false)
  const [listened, setListened] = useState<Set<string>>(() => new Set())
  const [playingId, setPlayingId] = useState<string | null>(null)
  const [finishing, setFinishing] = useState(false)
  const [completed, setCompleted] = useState(false)
  const [syncWarn, setSyncWarn] = useState(false)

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

  const allHeard = items.length > 0 && listened.size >= items.length

  const hear = async (item: ReadItem) => {
    stopAudio()
    setPlayingId(item.id)
    setListened((prev) => {
      const next = new Set(prev)
      next.add(item.id)
      return next
    })
    if (item.audio) {
      try {
        await play(assetUrl(item.audio))
      } catch {
        /* still allow progress if audio cannot decode in headless/offline browser */
      }
    }
    setPlayingId((cur) => (cur === item.id ? null : cur))
  }

  const finishReading = async () => {
    if (finishing) return
    stopAudio()
    setFinishing(true)
    const synced = await recordReading(unitId)
    void useSession.getState().loadGarden()
    void useSession.getState().loadHome()
    setFinishing(false)
    setCompleted(true)
    setSyncWarn(!synced)
    sfx('win')
  }

  return (
    <StudentShell>
      <main className="self-study-page" aria-labelledby="unit-read-title">
        <button
          type="button"
          onClick={() => {
            stopAudio()
            navigate(returnTo)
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
        ) : completed ? (
          <section className="mx-auto max-w-md rounded-3xl border border-[var(--line)] bg-card p-7 text-center shadow-sm">
            <div className="mb-3 flex justify-center">
              <Mascot size={136} mood="happy" />
            </div>
            <h1 id="unit-read-title" className="font-display text-2xl font-bold text-ink">
              点读完成！
            </h1>
            <p className="mt-1.5 text-sm text-[var(--ink-soft)]">
              {pack.unit.title} 已经跟读完一遍啦。
            </p>
            {syncWarn && (
              <p role="status" className="mt-2 rounded-xl bg-[#fbf1d8] px-3 py-2 text-xs font-semibold text-[#8a6116]">
                已保存在本机，连上网后会自动同步给老师。
              </p>
            )}
            <div className="mt-5 flex justify-center gap-3">
              <Button tone="white" onClick={() => setCompleted(false)}>
                再听一遍
              </Button>
              <Button tone="grass" onClick={() => navigate(returnTo)}>
                回到任务
              </Button>
            </div>
          </section>
        ) : (
          <>
            <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 id="unit-read-title" className="font-display text-[22px] font-bold text-ink">
                  {pack.unit.title} · 点读
                </h1>
                <div className="mt-0.5 text-xs text-[var(--ink-soft)] tabular-nums">
                  已听 {listened.size} / {items.length} 句
                </div>
              </div>
              <Button
                tone={allHeard ? 'grass' : 'white'}
                disabled={finishing}
                onClick={() => void finishReading()}
              >
                {finishing ? '正在记录…' : allHeard ? '完成点读' : '我读完了'}
              </Button>
            </header>

            <ol className="flex flex-col gap-2.5">
              {items.map((item, idx) => {
                const heard = listened.has(item.id)
                const active = playingId === item.id
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => void hear(item)}
                      className={`flex w-full items-center gap-3 rounded-2xl border p-4 text-left transition-colors ${
                        active
                          ? 'border-[var(--brand)] bg-[#ebf4e5]'
                          : heard
                            ? 'border-[#d3e2c8] bg-[#f7faf3]'
                            : 'border-[var(--line)] bg-card hover:border-[#c2d2b8]'
                      }`}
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
                  </li>
                )
              })}
            </ol>

            <div className="mt-6 flex justify-center">
              <Button tone="grass" size="lg" disabled={finishing} onClick={() => void finishReading()}>
                {finishing ? '正在记录…' : '完成本单元点读'}
              </Button>
            </div>
          </>
        )}
      </main>
    </StudentShell>
  )
}
