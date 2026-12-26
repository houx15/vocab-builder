import { useEffect, useState } from 'react'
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
  const garden = useSession((s) => s.garden)
  const [index, setIndex] = useState<ContentIndex | null>(null)
  const [bankTotal, setBankTotal] = useState<number | null>(null)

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
  }, [])

  const selectTab = (next: GrowthTab) => {
    setParams(next === 'record' ? {} : { tab: next }, { replace: true })
  }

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
              type="button"
              role="tab"
              aria-selected={tab === 'record'}
              onClick={() => selectTab('record')}
              className={`growth-tab ${tab === 'record' ? 'active' : ''}`}
            >
              <Icon name="calendar" size={15} />
              <span>学习记录</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'bank'}
              onClick={() => selectTab('bank')}
              className={`growth-tab ${tab === 'bank' ? 'active' : ''}`}
            >
              <Icon name="bank" size={15} />
              <span>单词银行</span>
              {bankTotal != null && bankTotal > 0 && (
                <span className="text-xs opacity-75 tabular-nums">{bankTotal}</span>
              )}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'album'}
              onClick={() => selectTab('album')}
              className={`growth-tab ${tab === 'album' ? 'active' : ''}`}
            >
              <Icon name="album" size={15} />
              <span>小芽相册</span>
            </button>
          </div>
        </header>

        {tab === 'record' && <StudyRecordTab index={index} />}
        {tab === 'bank' && <WordBankTab index={index} onSummaryChange={setBankTotal} />}
        {tab === 'album' && <SproutAlbumSection />}
      </main>
    </StudentShell>
  )
}
