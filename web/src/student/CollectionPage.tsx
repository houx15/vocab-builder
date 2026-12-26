import { ReturnLink, usePupilBack } from './pupilBack'
import { motion } from 'motion/react'
import { useEffect, useState } from 'react'
import { JoinedWord } from '../components/Block'
import { Icon } from '../components/Icon'
import { ExceptionBuddy } from '../components/StudyArt'
import { api, call } from '../lib/api'
import { sfx } from '../lib/audio'
import { assetUrl, loadIndex, loadPack, type Pack } from '../lib/content'
import { collectionStore, useSession } from '../lib/session'
import {
  isSproutKind,
  SPROUTS,
  sproutImageUrl,
  sproutInfo,
  STAGE_THRESHOLDS,
  stageFromLeaves,
  type SproutKind,
} from '../lib/sprout'
import { StudentShell } from './StudentShell'

function StickerArt({ pack, size }: { pack: Pack; size: number }) {
  if (pack.unit.sticker) {
    return <img src={assetUrl(pack.unit.sticker)} alt="" width={size} height={size} className="inline-block" draggable={false} />
  }
  const w = pack.words.find((x) => x.image)
  return (
    <div
      className="inline-flex rounded-full border-[3px] border-[var(--line)] bg-white p-2 shadow-[var(--shadow-pop)]"
      style={{ width: size, height: size }}
    >
      {w?.image && <img src={assetUrl(w.image)} alt="" className="h-full w-full" draggable={false} />}
    </div>
  )
}

/**
 * 收集册 (`/collection`): lives behind the sprout on Home.
 * Houses the 6-stage growth album (0/100/300/500/800/1000 words), 换一颗芽 (keeps all leaves & form),
 * unit stickers, and exception-word characters.
 */
export function CollectionPage() {
  const { to } = usePupilBack()
  return (
    <StudentShell>
      <main className="self-study-page" aria-labelledby="collection-title">
        <ReturnLink className="mb-3 inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--brand)] hover:underline">
          <Icon name="arrow-left" size={16} />
          {to === '/home' ? '返回任务' : '返回'}
        </ReturnLink>
        <SproutAlbumSection standalone />
      </main>
    </StudentShell>
  )
}

export function SproutAlbumSection({ standalone = false }: { standalone?: boolean }) {
  const home = useSession((s) => s.home)
  const garden = useSession((s) => s.garden)
  const chooseSprout = useSession((s) => s.chooseSprout)

  const [packs, setPacks] = useState<Pack[]>([])
  const [mastered, setMastered] = useState<Set<string>>(() => new Set(collectionStore.load().exceptionWords))
  const [retry, setRetry] = useState(0)
  const [failed, setFailed] = useState(false)
  const [loading, setLoading] = useState(true)

  const [switchingOpen, setSwitchingOpen] = useState(false)
  const [switchBusy, setSwitchBusy] = useState(false)
  const [switchMsg, setSwitchMsg] = useState<string | null>(null)

  useEffect(() => {
    void useSession.getState().loadGarden()
    void useSession.getState().loadHome()
  }, [])

  useEffect(() => {
    let active = true
    const fail = () => {
      if (active) setFailed(true)
    }
    void loadIndex()
      .then(async (idx) => {
        if (!active) return
        await Promise.all(
          idx.units.flatMap(({ unit }) => [
            loadPack(unit.id)
              .then((pack) => {
                if (active) {
                  setPacks((ps) =>
                    ps.some((x) => x.unit.id === unit.id) ? ps : [...ps, pack].sort((x, y) => x.unit.order - y.unit.order),
                  )
                }
              })
              .catch(fail),
            call(api.GET('/me/word-states', { params: { query: { unitId: unit.id } } }))
              .then((r) => {
                if (active) {
                  setMastered((m) => new Set([...m, ...r.items.filter((w) => w.hasMasteredOnce).map((w) => w.wordId)]))
                }
              })
              .catch(fail),
          ]),
        )
      })
      .catch(fail)
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [retry])

  const kind: SproutKind = isSproutKind(garden?.sproutKind) ? garden.sproutKind : 'sprout2'
  const info = sproutInfo(kind)
  const leaves = garden?.leaves ?? 0
  const currentStage = stageFromLeaves(leaves)

  const completedUnits = new Set([
    ...collectionStore.load().stickers,
    ...(home?.units.filter((u) => u.status === 'completed').map((u) => u.unitId) ?? []),
  ])
  const exceptionWords = packs.flatMap((p) => p.words.filter((w) => w.isException))

  const handleSwitchSprout = async (nextKind: SproutKind) => {
    if (switchBusy || nextKind === kind) {
      setSwitchingOpen(false)
      return
    }
    setSwitchBusy(true)
    setSwitchMsg(null)
    try {
      await chooseSprout(nextKind, true)
      sfx('win')
      setSwitchMsg(`已经换成${sproutInfo(nextKind).name}，${leaves} 片叶子和当前成长阶段都原样保留。`)
      setSwitchingOpen(false)
    } catch {
      setSwitchMsg('暂时没换成功，检查网络后再试一次。')
    } finally {
      setSwitchBusy(false)
    }
  }

  return (
    <div data-testid="sprout-album-tab">
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#d5e4c8] bg-gradient-to-b from-[#eff6e7] to-[#e4f0d8] px-4 py-3.5">
        <div className="flex items-center gap-3">
          <img
            src={sproutImageUrl(kind, currentStage, 'well')}
            alt=""
            width={48}
            height={48}
            className="h-12 w-12 shrink-0 object-contain"
            draggable={false}
          />
          <div>
            {standalone ? (
              <h1 id="collection-title" className="font-display text-[20px] font-bold text-[var(--brand)]">
                小芽相册
              </h1>
            ) : (
              <div className="font-display text-[17px] font-bold text-[var(--brand)]">{info.name}</div>
            )}
            <p className="mt-0.5 text-xs text-[#486653] tabular-nums">
              {leaves} 片叶子 · {completedUnits.size} 枚单元贴纸
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setSwitchingOpen((v) => !v)}
          className="self-study-sub-btn"
        >
          <Icon name="leaf" size={15} className="text-[var(--brand)]" />
          换一颗芽
        </button>
      </header>

        {switchMsg && (
          <p role="status" className="mb-4 rounded-2xl bg-[#e7f2e2] px-4 py-2.5 text-sm font-semibold text-[var(--brand)]">
            {switchMsg}
          </p>
        )}

        {/* Inline 3-sprout switcher (keeps leaves and stage intact) */}
        {switchingOpen && (
          <section className="mb-5 rounded-2xl border border-[#cde0c0] bg-[#f4f8ee] p-4" aria-label="选择小芽">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="text-sm font-bold text-ink">换一颗小芽（已攒叶片和成长阶段都不会少）</div>
              <button type="button" onClick={() => setSwitchingOpen(false)} className="text-xs font-semibold text-[var(--ink-soft)] hover:text-ink">
                收起
              </button>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {SPROUTS.map((s) => {
                const isCurrent = s.id === kind
                return (
                  <button
                    key={s.id}
                    type="button"
                    disabled={switchBusy}
                    onClick={() => void handleSwitchSprout(s.id)}
                    className={`flex items-center gap-3 rounded-2xl border p-3 text-left transition-colors ${
                      isCurrent
                        ? 'border-[var(--brand)] bg-card shadow-xs'
                        : 'border-[var(--line)] bg-card/75 hover:bg-card'
                    }`}
                  >
                    <img
                      src={sproutImageUrl(s.id, currentStage, 'well')}
                      alt={s.name}
                      width={64}
                      height={64}
                      className="h-14 w-14 shrink-0 object-contain"
                      draggable={false}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-ink">{s.name}</div>
                      <div className="text-xs text-[var(--ink-soft)]">{isCurrent ? '当前小芽' : s.blurb}</div>
                    </div>
                  </button>
                )
              })}
            </div>
          </section>
        )}

        {/* Section 1: 6-stage Growth Album */}
        <section className="mb-5 rounded-2xl border border-[var(--line)] bg-card p-5" aria-labelledby="album-stages-heading">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 id="album-stages-heading" className="font-display text-[17px] font-bold text-ink">
              成长形态
            </h2>
            <span className="text-xs text-[var(--ink-soft)] tabular-nums">已解锁 {currentStage + 1} / 6 个形态</span>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {STAGE_THRESHOLDS.map((threshold, stageIdx) => {
              const unlocked = leaves >= threshold
              const isCurrent = stageIdx === currentStage
              const remaining = Math.max(0, threshold - leaves)
              return (
                <div
                  key={threshold}
                  className={`flex flex-col items-center rounded-2xl border p-3 text-center ${
                    isCurrent
                      ? 'border-[var(--brand)] bg-[#eef5e8]'
                      : unlocked
                        ? 'border-[#dbe5d2] bg-[#fafcf7]'
                        : 'border-[var(--line)] bg-[#f7f4ec]'
                  }`}
                >
                  <div className="flex h-24 w-24 items-end justify-center">
                    <img
                      src={sproutImageUrl(kind, stageIdx, 'well')}
                      alt={info.stageNames[stageIdx]}
                      width={96}
                      height={96}
                      className={`h-22 w-22 object-contain ${unlocked ? '' : 'opacity-35 grayscale'}`}
                      draggable={false}
                    />
                  </div>
                  <div className="mt-1.5 text-[13px] font-bold text-ink">{info.stageNames[stageIdx]}</div>
                  <div className="mt-0.5 text-[11px] text-[var(--ink-soft)] tabular-nums">
                    {isCurrent ? '当前形态' : unlocked ? `${threshold} 词已达成` : `还差 ${remaining} 片`}
                  </div>
                </div>
              )
            })}
          </div>
        </section>

        {failed && (
          <p role="alert" className="entry-error mb-4">
            收集册有些内容没加载成功。
            <button
              type="button"
              className="entry-link ml-2"
              onClick={() => {
                setLoading(true)
                setFailed(false)
                setRetry((n) => n + 1)
              }}
            >
              重试
            </button>
          </p>
        )}

        {/* Section 2: Unit Stickers */}
        <section className="mb-5 rounded-2xl border border-[var(--line)] bg-card p-5" aria-labelledby="stickers-heading">
          <h2 id="stickers-heading" className="mb-3 font-display text-[18px] font-bold text-ink">
            单元贴纸
          </h2>
          {loading ? (
            <p role="status" className="text-sm text-[var(--ink-soft)]">
              正在加载贴纸…
            </p>
          ) : packs.length === 0 ? (
            <p className="text-sm text-[var(--ink-soft)]">完成单元后，贴纸会出现在这里。</p>
          ) : (
            <div className="flex flex-wrap gap-3">
              {packs.map((p) => {
                const got = completedUnits.has(p.unit.id)
                return (
                  <div
                    key={p.unit.id}
                    title={p.unit.title}
                    className={`flex h-24 w-24 flex-col items-center justify-center rounded-2xl border p-2 ${
                      got ? 'border-[#d7e2cc] bg-[#f8fbf4]' : 'border-[var(--line)] bg-[#f7f4ec] opacity-35 grayscale'
                    }`}
                  >
                    <StickerArt pack={p} size={74} />
                  </div>
                )
              })}
            </div>
          )}
        </section>

        {/* Section 3: Exception Word Characters */}
        {exceptionWords.length > 0 && (
          <section className="rounded-2xl border border-[var(--line)] bg-card p-5" aria-labelledby="exception-heading">
            <h2 id="exception-heading" className="mb-1 font-display text-[18px] font-bold text-ink">
              特别词角色
            </h2>
            <p className="mb-4 text-xs text-[var(--ink-soft)]">在拼写环节一次拼对特别词即可收集。</p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {exceptionWords.map((w) => {
                const got = mastered.has(w.id)
                return (
                  <motion.div
                    key={w.id}
                    whileHover={{ rotate: got ? -2 : 0 }}
                    className={`flex flex-col items-center gap-2 rounded-2xl border border-[var(--line)] p-3 sm:p-4 ${
                      got ? 'bg-[#FFF3C4]' : 'bg-[#faf7ef]'
                    }`}
                  >
                    <ExceptionBuddy word={w.text} collected={got} />
                    {got ? <JoinedWord word={w} size="sm" /> : null}
                    <span className="text-xs text-[var(--ink-soft)]">{got ? w.zh : '还没收集'}</span>
                  </motion.div>
                )
              })}
            </div>
          </section>
        )}
      </div>
  )
}
