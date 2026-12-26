import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Icon } from '../components/Icon'
import type { ContentIndex } from '../gen/content.zod'
import { loadIndex } from '../lib/content'
import { useSession } from '../lib/session'
import { SproutAlbumSection } from './CollectionPage'
import { StudentShell } from './StudentShell'
import { StudyRecordTab } from './StudyRecordTab'
import { WordBankTab } from './WordBankTab'

export type GrowthTab = 'record' | 'bank' | 'album'

const TAB_ORDER: readonly GrowthTab[] = ['record', 'bank', 'album']

function parseTab(raw: string | null, fallback: GrowthTab): GrowthTab {
  if (raw === 'record' || raw === 'bank' || raw === 'album') return raw
  return fallback
}

/**
 * Third pupil tab: 成长 (/growth).
 * - 学习记录 (default): warm leaf calendar + day-by-day real study log.
 * - 单词银行: growing word savings, tricky words first with 1-press practice, word history drawer.
 * - 小芽相册: sprout 6-stage album + 换一颗芽 + unit stickers (moved here from /collection).
 */
export function GrowthPage({ defaultTab = 'record' }: { defaultTab?: GrowthTab }) {
  const [params, setParams] = useSearchParams()
  const tab = parseTab(params.get('tab'), defaultTab)
  const studentId = useSession((s) => s.student?.id)
  const garden = useSession((s) => s.garden)
  const [index, setIndex] = useState<ContentIndex | null>(null)
  const [bankSummary, setBankSummary] = useState<{ studentId: string; total: number } | null>(null)
  const tabRefs = useRef<Record<GrowthTab, HTMLButtonElement | null>>({
    record: null,
    bank: null,
    album: null,
  })

  useEffect(() => {
    let live = true
    void useSession.getState().loadGarden()
    void useSession.getState().loadHome()
    void loadIndex()
      .then((cat) => {
        if (live) setIndex(cat)
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [studentId])

  const selectTab = (next: GrowthTab) => {
    setParams(next === 'record' && defaultTab === 'record' ? {} : { tab: next }, { replace: true })
  }

  const onTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, current: GrowthTab) => {
    const idx = TAB_ORDER.indexOf(current)
    let nextIdx = -1
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % TAB_ORDER.length
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + TAB_ORDER.length) % TAB_ORDER.length
    else if (e.key === 'Home') nextIdx = 0
    else if (e.key === 'End') nextIdx = TAB_ORDER.length - 1
    if (nextIdx === -1) return
    e.preventDefault()
    const nextTab = TAB_ORDER[nextIdx]
    selectTab(nextTab)
    tabRefs.current[nextTab]?.focus()
  }

  const bankTotal = bankSummary && bankSummary.studentId === studentId ? bankSummary.total : null

  const handleBankSummaryChange = useCallback(
    (total: number) => {
      if (!studentId) return
      setBankSummary((prev) => (prev && prev.studentId === studentId && prev.total === total ? prev : { studentId, total }))
    },
    [studentId],
  )

  return (
    <StudentShell>
      <main className="growth-page" aria-labelledby="growth-page-title">
        <header className="growth-head">
          <div className="flex items-center gap-3">
            <h1 id="growth-page-title" className="font-display text-[22px] font-bold text-ink">
              成长
            </h1>
            {garden && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#eef5e8] px-2.5 py-0.5 text-xs font-bold text-[var(--brand)] tabular-nums md:hidden">
                <Icon name="leaf" size={13} />
                {garden.leaves} 片
              </span>
            )}
          </div>

          <div className="growth-tabs" role="tablist" aria-label="成长分区">
            <button
              ref={(el) => { tabRefs.current.record = el }}
              type="button"
              role="tab"
              aria-selected={tab === 'record'}
              tabIndex={tab === 'record' ? 0 : -1}
              onClick={() => selectTab('record')}
              onKeyDown={(e) => onTabKeyDown(e, 'record')}
              className={`growth-tab ${tab === 'record' ? 'active' : ''}`}
            >
              <Icon name="calendar" size={15} />
              <span>学习记录</span>
            </button>
            <button
              ref={(el) => { tabRefs.current.bank = el }}
              type="button"
              role="tab"
              aria-selected={tab === 'bank'}
              tabIndex={tab === 'bank' ? 0 : -1}
              onClick={() => selectTab('bank')}
              onKeyDown={(e) => onTabKeyDown(e, 'bank')}
              className={`growth-tab ${tab === 'bank' ? 'active' : ''}`}
            >
              <Icon name="bank" size={15} />
              <span>单词银行</span>
              {bankTotal != null && bankTotal > 0 && (
                <span className="text-xs opacity-75 tabular-nums">{bankTotal}</span>
              )}
            </button>
            <button
              ref={(el) => { tabRefs.current.album = el }}
              type="button"
              role="tab"
              aria-selected={tab === 'album'}
              tabIndex={tab === 'album' ? 0 : -1}
              onClick={() => selectTab('album')}
              onKeyDown={(e) => onTabKeyDown(e, 'album')}
              className={`growth-tab ${tab === 'album' ? 'active' : ''}`}
            >
              <Icon name="album" size={15} />
              <span>小芽相册</span>
            </button>
          </div>
        </header>

        {tab === 'record' && <StudyRecordTab index={index} />}
        {tab === 'bank' && <WordBankTab index={index} onSummaryChange={handleBankSummaryChange} />}
        {tab === 'album' && <SproutAlbumSection />}
      </main>
    </StudentShell>
  )
}
