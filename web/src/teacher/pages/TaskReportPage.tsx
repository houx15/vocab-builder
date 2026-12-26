import { useEffect, useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { ActionButton, EmptyState, ErrorState, LoadingState } from '../../components/DesignPrimitives'
import { Icon } from '../../components/Icon'
import { invalidate, useContentIndex, useStudents, useTaskReport, useTeacherBase } from '../data'
import { dateInTz, unitLabel } from '../taskFormat'
import type { TaskRecipient } from '../types'

interface WordRow {
  text: string
  meaning: string
}

interface SummaryStat {
  label: string
  value: string
}

function sproutStageFromLeaves(leaves: number): number {
  if (leaves >= 1000) return 1000
  if (leaves >= 800) return 800
  if (leaves >= 500) return 500
  if (leaves >= 300) return 300
  if (leaves >= 100) return 100
  return 0
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = src
  })
}

function buildSummaryStats(recipient: TaskRecipient): SummaryStat[] {
  const s = recipient.summary
  const stats: SummaryStat[] = []
  if (s) {
    if (s.seconds != null && s.seconds > 0) {
      const mins = Math.max(1, Math.round(s.seconds / 60))
      stats.push({ label: '学习', value: `${mins} 分钟` })
    }
    if (s.newWords.length > 0) {
      stats.push({ label: '新掌握', value: `${s.newWords.length} 词` })
    }
    if (s.readUnits > 0) {
      stats.push({ label: '点读', value: `${s.readUnits} 个单元` })
    }
    if (s.reviewed > 0) {
      stats.push({ label: '复习', value: `${s.reviewed} 词` })
    }
    if (s.dictationAccuracy != null && s.dictationTotal > 0) {
      stats.push({ label: '听写正确率', value: `${Math.round(s.dictationAccuracy)}%` })
    }
    return stats
  }

  // Fallback when server summary object is absent (older test fixtures)
  if (recipient.stats.responseMs != null && recipient.stats.responseMs > 0) {
    const mins = Math.max(1, Math.round(recipient.stats.responseMs / 60_000))
    stats.push({ label: '学习', value: `${mins} 分钟` })
  }
  if (recipient.stats.words.length > 0) {
    stats.push({ label: '新掌握', value: `${recipient.stats.words.length} 词` })
  }
  if (recipient.stats.accuracy != null) {
    stats.push({ label: '听写正确率', value: `${Math.round(recipient.stats.accuracy)}%` })
  }
  return stats
}

function buildWordColumns(recipient: TaskRecipient): { weak: WordRow[]; mastered: WordRow[] } {
  const weak: WordRow[] = recipient.stats.wrongWords.map((w) => ({ text: w.word, meaning: w.meaning }))
  const mastered: WordRow[] = recipient.summary
    ? recipient.summary.newWords.map((w) => ({ text: w.text, meaning: w.meaning }))
    : recipient.stats.words
        .filter((w) => !recipient.stats.wrongWords.some((x) => x.unitId === w.unitId && x.wordId === w.wordId))
        .map((w) => ({ text: w.word, meaning: w.meaning }))
  return { weak, mastered }
}

/**
 * 分享报告 / 今日打卡报告 (`/teacher/reports/:taskId?student=...`).
 * - Generates the actual portrait PNG directly using Canvas (`renderCheckinReportPng`).
 * - Shows the generated image on screen with a single `下载图片` button (and student switcher when needed).
 * - Uses pupil's real sprout image, short labels without hedging words, omits missing numbers completely,
 *   and renders 需加强 + 新掌握 in 2 columns (equal width for few words, wider 2-subcolumn right for many).
 */
export function TaskReportPage() {
  const { taskId } = useParams()
  const [params, setParams] = useSearchParams()
  const base = useTeacherBase()

  const requestedStudentId = params.get('student')
  const reportQ = useTaskReport(taskId, requestedStudentId)
  const studentsQ = useStudents()
  const idx = useContentIndex().data
  const task = reportQ.data

  const studentsById = useMemo(
    () => new Map((studentsQ.data?.items ?? []).map((s) => [s.id, s])),
    [studentsQ.data],
  )

  const missingRequestedStudent =
    !!task && !!requestedStudentId && !task.recipients.some((r) => r.studentId === requestedStudentId)
  const recipient: TaskRecipient | undefined = !task
    ? undefined
    : requestedStudentId
      ? task.recipients.find((r) => r.studentId === requestedStudentId)
      : task.recipients[0]

  const [now] = useState(() => new Date())
  const [pngUrl, setPngUrl] = useState<string | null>(null)
  const [pngError, setPngError] = useState<string | null>(null)

  const unitIds = useMemo(() => {
    if (!task) return [] as string[]
    const set = new Set<string>()
    for (const r of task.recipients) for (const it of r.items) if (it.unitId) set.add(it.unitId)
    return [...set]
  }, [task])

  const units = unitIds.map((id) => unitLabel(idx, id))
  const heading = task?.weakWordCount && unitIds.length === 0
    ? `每人最弱 ${task.weakWordCount} 词 · 听写`
    : unitIds.length <= 1
      ? (units[0]?.title ?? '学习任务')
      : `${units[0].title} 等 ${unitIds.length} 单元`

  const namesReady =
    !reportQ.loading &&
    !studentsQ.loading &&
    reportQ.fresh !== false &&
    studentsQ.fresh !== false &&
    !reportQ.error &&
    !studentsQ.error &&
    !!studentsQ.data

  const safeStudentName = (studentId: string, nickname: string): string => {
    const stu = studentsById.get(studentId)
    if (!namesReady || (stu && nickname.trim() === stu.studentNumber.trim())) return '小芽同学'
    return nickname
  }

  const student = recipient ? studentsById.get(recipient.studentId) : undefined
  const displayName = recipient ? safeStudentName(recipient.studentId, recipient.nickname) : '小芽同学'
  const stage = sproutStageFromLeaves(student?.leaves ?? 100)
  const sproutSrc = `/art/sprouts/sprout2-${stage}.webp`
  const dateText = useMemo(() => {
    const refIso = recipient?.summary?.completedAt ?? now.toISOString()
    return new Date(refIso).toLocaleDateString('zh-CN', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    })
  }, [recipient?.summary?.completedAt, now])

  const summaryStats = useMemo(() => (recipient ? buildSummaryStats(recipient) : []), [recipient])
  const { weak, mastered } = useMemo(
    () => (recipient ? buildWordColumns(recipient) : { weak: [], mastered: [] }),
    [recipient],
  )

  useEffect(() => {
    if (!recipient || !namesReady || missingRequestedStudent) {
      setPngUrl(null)
      return
    }
    let cancelled = false
    let objectUrl: string | null = null
    setPngError(null)
    renderCheckinReportPng({
      displayName,
      dateText,
      heading,
      sproutSrc,
      summaryStats,
      weak,
      mastered,
    }).then(
      (url) => {
        if (cancelled) {
          URL.revokeObjectURL(url)
          return
        }
        objectUrl = url
        setPngUrl(url)
      },
      (err: unknown) => {
        if (!cancelled) {
          setPngUrl(null)
          setPngError(err instanceof Error ? err.message : '图片生成失败')
        }
      },
    )
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [recipient, namesReady, missingRequestedStudent, displayName, dateText, heading, sproutSrc, summaryStats, weak, mastered])

  if (reportQ.error && !task) {
    return (
      <div>
        <Link to={`${base}/tasks/${taskId}`} className="mb-3 inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--brand)] hover:underline">
          <Icon name="arrow-left" size={15} />
          返回任务
        </Link>
        <ErrorState
          message={reportQ.errorStatus === 404 ? '找不到这份报告。' : reportQ.error}
          onRetry={reportQ.errorStatus === 404 || reportQ.errorStatus === 403 ? undefined : () => invalidate(`taskReport:${taskId}`)}
        />
      </div>
    )
  }
  if (!task) return <LoadingState rows={3} />

  const downloadPng = async () => {
    if (!recipient || !namesReady) return
    const url =
      pngUrl ??
      (await renderCheckinReportPng({
        displayName,
        dateText,
        heading,
        sproutSrc,
        summaryStats,
        weak,
        mastered,
      }))
    const safeHeading = heading.replace(/[/\\:*?"<>|]/g, '-').slice(0, 32)
    const a = document.createElement('a')
    a.href = url
    a.download = `今日打卡报告-${safeHeading}-${dateInTz(now)}.png`
    a.click()
    if (url !== pngUrl) URL.revokeObjectURL(url)
  }

  return (
    <div className="mx-auto max-w-[720px]">
      <Link
        to={`${base}/tasks/${task.id}`}
        className="mb-2 inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--brand)] hover:underline"
      >
        <Icon name="arrow-left" size={15} />
        返回 {heading}
      </Link>

      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-[24px] font-bold text-ink">今日打卡报告</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {task.recipients.length > 1 && !missingRequestedStudent && (
            <select
              aria-label="选择学生"
              value={recipient?.studentId ?? ''}
              onChange={(e) => setParams({ student: e.target.value }, { replace: true })}
              className="h-10 rounded-xl border border-[var(--line-strong)] bg-card px-3 text-sm font-semibold text-ink"
            >
              {task.recipients.map((r) => (
                <option key={r.studentId} value={r.studentId}>
                  {safeStudentName(r.studentId, r.nickname)}
                </option>
              ))}
            </select>
          )}
          {recipient && !missingRequestedStudent && (
            <ActionButton variant="primary" disabled={!namesReady} onClick={() => void downloadPng()}>
              <Icon name="share" size={16} />
              下载图片
            </ActionButton>
          )}
        </div>
      </header>

      {(reportQ.error || studentsQ.error) && (
        <div
          role="alert"
          className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e8c6ba] bg-[var(--terra-soft)] px-4 py-2.5 text-xs font-semibold text-[var(--terra-ink)]"
        >
          <span>
            {studentsQ.error
              ? `学生名册刷新失败（${studentsQ.error}），暂不可导出报告`
              : `刷新失败（${reportQ.error}），请重试`}
          </span>
          <ActionButton size="sm" variant="secondary" onClick={() => invalidate(`taskReport:${task.id}`, 'students:')}>
            重试
          </ActionButton>
        </div>
      )}

      {!namesReady ? (
        <div className="y-card p-6">
          <LoadingState rows={2} label="正在生成打卡报告…" />
        </div>
      ) : missingRequestedStudent ? (
        <div className="y-card p-6">
          <EmptyState
            icon="students"
            title="找不到该学生的报告"
            detail="该学生可能已被移除或不在本次任务名单中，不会代换为其他学生。"
            action={
              <ActionButton variant="secondary" onClick={() => setParams({}, { replace: true })}>
                查看本任务其他学生
              </ActionButton>
            }
          />
        </div>
      ) : recipient ? (
        <div className="flex flex-col items-center gap-3">
          {/* Generated portrait PNG image preview (exact file that downloads) */}
          {pngUrl ? (
            <div className="w-full max-w-[540px] overflow-hidden rounded-[26px] border border-[#d7e2cb] bg-[var(--meadow)] shadow-sm">
              <img
                src={pngUrl}
                alt={`${displayName} 今日打卡报告`}
                data-testid="report-png-preview"
                className="block h-auto w-full"
              />
            </div>
          ) : (
            /* Accessible live fallback preview (also used in headless environments without full canvas blob support) */
            <ReportPreviewFallback
              displayName={displayName}
              dateText={dateText}
              heading={heading}
              sproutSrc={sproutSrc}
              summaryStats={summaryStats}
              weak={weak}
              mastered={mastered}
            />
          )}

          {pngError && (
            <p role="status" className="text-xs text-[var(--ink-muted)]">
              当前为页面预览（{pngError}）
            </p>
          )}
        </div>
      ) : (
        <div className="y-card p-6">
          <EmptyState title="暂无可导出的学生报告" />
        </div>
      )}
    </div>
  )
}

function ReportPreviewFallback({
  displayName,
  dateText,
  heading,
  sproutSrc,
  summaryStats,
  weak,
  mastered,
}: {
  displayName: string
  dateText: string
  heading: string
  sproutSrc: string
  summaryStats: SummaryStat[]
  weak: WordRow[]
  mastered: WordRow[]
}) {
  const manyMastered = mastered.length > 12
  return (
    <article
      data-testid="report-card-preview"
      className="w-full max-w-[540px] rounded-[26px] border border-[#d7e2cb] bg-[var(--meadow)] p-5 shadow-sm"
    >
      <div className="mb-3.5 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <span className="inline-block rounded-full bg-[var(--sun)] px-3 py-0.5 text-xs font-bold text-[var(--brand)]">
            今日打卡报告
          </span>
          <div className="mt-2 truncate text-[22px] font-bold leading-snug text-[var(--brand)]">{displayName}</div>
          <div className="mt-0.5 text-xs text-[var(--ink-soft)] tabular-nums">
            {dateText} · {heading}
          </div>
        </div>
        <div className="grid h-16 w-16 shrink-0 place-items-center rounded-full bg-[#f9f6e8]">
          <img src={sproutSrc} alt="" className="h-14 w-14 object-contain" />
        </div>
      </div>

      <div className="rounded-[20px] bg-card p-4">
        {summaryStats.length > 0 && (
          <div className="mb-4 flex flex-wrap gap-3 border-b border-[var(--line)] pb-3.5 tabular-nums">
            {summaryStats.map((st) => (
              <div key={st.label} className="min-w-[84px] flex-1">
                <div className="text-[11px] text-[var(--ink-muted)]">{st.label}</div>
                <div className="mt-0.5 text-[16px] font-bold text-[var(--brand)]">{st.value}</div>
              </div>
            ))}
          </div>
        )}

        {(weak.length > 0 || mastered.length > 0) && (
          <div className={`grid gap-3 ${manyMastered ? 'sm:grid-cols-[1fr_1.9fr]' : 'sm:grid-cols-2'}`}>
            {weak.length > 0 && (
              <div className="rounded-[14px] border border-[#efc9bc] bg-[var(--terra-soft)] p-3">
                <div className="mb-2 flex items-center justify-between text-xs font-bold text-[var(--terra-ink)] tabular-nums">
                  <span>需加强</span>
                  <span>{weak.length} 词</span>
                </div>
                <table className="w-full border-collapse text-xs">
                  <tbody>
                    {weak.map((w, i) => (
                      <tr key={i} className="border-b border-[#963f29]/10 last:border-0">
                        <td className="py-1 pr-2 font-word font-bold text-[var(--terra-ink)]">{w.text}</td>
                        <td className="py-1 text-right text-[var(--ink-soft)]">{w.meaning}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {mastered.length > 0 && (
              <div className="rounded-[14px] border border-[var(--line)] bg-[#f8f6ee] p-3">
                <div className="mb-2 flex items-center justify-between text-xs font-bold text-[var(--brand)] tabular-nums">
                  <span>新掌握</span>
                  <span>{mastered.length} 词</span>
                </div>
                <div className={manyMastered ? 'grid grid-cols-2 gap-x-3 gap-y-1' : 'flex flex-col gap-1'}>
                  {mastered.map((w, i) => (
                    <div key={i} className="flex items-baseline justify-between gap-2 border-b border-[var(--line)]/60 py-1 text-xs last:border-0">
                      <span className="truncate font-word font-bold text-ink">{w.text}</span>
                      <span className="shrink-0 text-[11px] text-[var(--ink-soft)]">{w.meaning}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="mt-3.5 flex items-center justify-between px-1">
        <div>
          <div className="text-[13px] font-bold text-[var(--brand)]">每天进步一点点</div>
          <div className="text-[11px] text-[var(--ink-muted)]">芽芽单词</div>
        </div>
      </div>
    </article>
  )
}

/**
 * Generates the portrait PNG report card matching the approved design (`04-report-card-portrait.png`)
 * and all `picture-notes.md` + `decisions.md` rules:
 * - Uses the pupil's own sprout WebP asset
 * - Short labels only, omitting any missing stat row
 * - 需加强 (left soft-red table) + 新掌握 (right table): equal width for <= 12 new words,
 *   wider 2-subcolumn right when > 12 new words (e.g. 40 words)
 * - No bubbles, no left accent bar, clean portrait ratio, footer `每天进步一点点`.
 */
export async function renderCheckinReportPng({
  displayName,
  dateText,
  heading,
  sproutSrc,
  summaryStats,
  weak,
  mastered,
}: {
  displayName: string
  dateText: string
  heading: string
  sproutSrc: string
  summaryStats: SummaryStat[]
  weak: WordRow[]
  mastered: WordRow[]
}): Promise<string> {
  const sprout = await loadImage(sproutSrc).catch(() => null)

  const W = 1080
  const PAD = 48
  const SHEET_X = PAD
  const SHEET_W = W - PAD * 2
  const INNER_PAD = 36
  const INNER_X = SHEET_X + INNER_PAD
  const INNER_W = SHEET_W - INNER_PAD * 2
  const GAP = 24

  const hasWeak = weak.length > 0
  const hasMastered = mastered.length > 0
  const useTwoSubCols = mastered.length > 12

  let weakW = 0
  let masteredW = 0
  if (hasWeak && hasMastered) {
    if (useTwoSubCols) {
      weakW = Math.round((INNER_W - GAP) * 0.35)
      masteredW = INNER_W - GAP - weakW
    } else {
      weakW = Math.floor((INNER_W - GAP) / 2)
      masteredW = INNER_W - GAP - weakW
    }
  } else if (hasWeak) {
    weakW = INNER_W
  } else if (hasMastered) {
    masteredW = INNER_W
  }

  const ROW_H = 44
  const COL_HEAD_H = 56
  const COL_PAD_V = 24
  const weakRows = weak.length
  const masteredRows = useTwoSubCols ? Math.ceil(mastered.length / 2) : mastered.length
  const tableContentRows = Math.max(weakRows, masteredRows)
  const wordBlockH = hasWeak || hasMastered ? COL_HEAD_H + tableContentRows * ROW_H + COL_PAD_V * 2 : 0

  const HEADER_H = 264
  const KPI_H = summaryStats.length > 0 ? 128 : 0
  const SHEET_H = INNER_PAD * 2 + KPI_H + (KPI_H > 0 && wordBlockH > 0 ? 28 : 0) + wordBlockH
  const FOOTER_H = 112
  const H = Math.max(760, HEADER_H + SHEET_H + FOOTER_H)

  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('浏览器不支持导出图片')

  const sans = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif'
  const wordFont = 'Andika, "PingFang SC", sans-serif'

  const rr = (x: number, y: number, w: number, h: number, r: number, fill: string, stroke?: string) => {
    ctx.fillStyle = fill
    ctx.beginPath()
    ctx.roundRect(x, y, w, h, r)
    ctx.fill()
    if (stroke) {
      ctx.strokeStyle = stroke
      ctx.lineWidth = 2
      ctx.stroke()
    }
  }

  // Meadow background
  rr(0, 0, W, H, 0, '#edf2e2')

  // Top badge
  rr(PAD, 46, 224, 48, 24, '#f2cf74')
  ctx.fillStyle = '#315648'
  ctx.font = `700 26px ${sans}`
  ctx.textBaseline = 'middle'
  ctx.fillText('今日打卡报告', PAD + 34, 70)

  // Pupil name + subtitle
  ctx.fillStyle = '#315648'
  ctx.font = `700 54px ${sans}`
  ctx.fillText(displayName, PAD, 148, W - PAD * 2 - 190)

  ctx.fillStyle = '#5b6b62'
  ctx.font = `500 26px ${wordFont}`
  ctx.fillText(`${dateText} · ${heading}`, PAD, 206, W - PAD * 2 - 190)

  // Real pupil sprout circle
  const circleSize = 152
  const cx = W - PAD - circleSize
  const cy = 58
  rr(cx, cy, circleSize, circleSize, circleSize / 2, '#f9f6e8')
  if (sprout) {
    ctx.drawImage(sprout, cx + 14, cy + 14, circleSize - 28, circleSize - 28)
  }

  // Main white sheet
  rr(SHEET_X, HEADER_H, SHEET_W, SHEET_H, 34, '#fffdf8', '#e4ddcc')

  let curY = HEADER_H + INNER_PAD

  // Summary KPI row (only existing numbers)
  if (summaryStats.length > 0) {
    const colW = INNER_W / summaryStats.length
    summaryStats.forEach((st, i) => {
      const x = INNER_X + i * colW
      ctx.fillStyle = '#76857d'
      ctx.font = `600 24px ${sans}`
      ctx.fillText(st.label, x, curY + 22, colW - 12)
      ctx.fillStyle = '#315648'
      ctx.font = `700 38px ${sans}`
      ctx.fillText(st.value, x, curY + 72, colW - 12)
    })
    curY += KPI_H
    if (wordBlockH > 0) {
      ctx.strokeStyle = '#e4ddcc'
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(INNER_X, curY)
      ctx.lineTo(INNER_X + INNER_W, curY)
      ctx.stroke()
      curY += 28
    }
  }

  // 2-column word tables (no bubbles, no left accent bar)
  if (hasWeak) {
    const colX = INNER_X
    const colH = COL_HEAD_H + tableContentRows * ROW_H + COL_PAD_V * 2
    rr(colX, curY, weakW, colH, 24, '#fcece7', '#efc9bc')

    ctx.fillStyle = '#963f29'
    ctx.font = `700 26px ${sans}`
    ctx.fillText('需加强', colX + 24, curY + COL_PAD_V + 18)
    ctx.textAlign = 'right'
    ctx.fillText(`${weak.length} 词`, colX + weakW - 24, curY + COL_PAD_V + 18)
    ctx.textAlign = 'left'

    weak.forEach((w, i) => {
      const ry = curY + COL_PAD_V + COL_HEAD_H + i * ROW_H
      if (i > 0) {
        ctx.strokeStyle = 'rgba(150, 63, 41, 0.14)'
        ctx.lineWidth = 1.5
        ctx.beginPath()
        ctx.moveTo(colX + 24, ry)
        ctx.lineTo(colX + weakW - 24, ry)
        ctx.stroke()
      }
      ctx.fillStyle = '#963f29'
      ctx.font = `700 25px ${wordFont}`
      ctx.fillText(w.text, colX + 24, ry + ROW_H / 2, weakW * 0.54)
      ctx.fillStyle = '#5b6b62'
      ctx.font = `500 22px ${sans}`
      ctx.textAlign = 'right'
      ctx.fillText(w.meaning, colX + weakW - 24, ry + ROW_H / 2, weakW * 0.4)
      ctx.textAlign = 'left'
    })
  }

  if (hasMastered) {
    const colX = hasWeak ? INNER_X + weakW + GAP : INNER_X
    const colH = COL_HEAD_H + tableContentRows * ROW_H + COL_PAD_V * 2
    rr(colX, curY, masteredW, colH, 24, '#f8f6ee', '#e4ddcc')

    ctx.fillStyle = '#315648'
    ctx.font = `700 26px ${sans}`
    ctx.fillText('新掌握', colX + 24, curY + COL_PAD_V + 18)
    ctx.textAlign = 'right'
    ctx.fillText(`${mastered.length} 词`, colX + masteredW - 24, curY + COL_PAD_V + 18)
    ctx.textAlign = 'left'

    if (useTwoSubCols) {
      const subGap = 28
      const subW = (masteredW - 48 - subGap) / 2
      mastered.forEach((w, i) => {
        const subCol = i % 2
        const row = Math.floor(i / 2)
        const sx = colX + 24 + subCol * (subW + subGap)
        const ry = curY + COL_PAD_V + COL_HEAD_H + row * ROW_H
        if (row > 0) {
          ctx.strokeStyle = 'rgba(228, 221, 204, 0.85)'
          ctx.lineWidth = 1.5
          ctx.beginPath()
          ctx.moveTo(sx, ry)
          ctx.lineTo(sx + subW, ry)
          ctx.stroke()
        }
        ctx.fillStyle = '#24342c'
        ctx.font = `700 24px ${wordFont}`
        ctx.fillText(w.text, sx, ry + ROW_H / 2, subW * 0.56)
        ctx.fillStyle = '#5b6b62'
        ctx.font = `500 21px ${sans}`
        ctx.textAlign = 'right'
        ctx.fillText(w.meaning, sx + subW, ry + ROW_H / 2, subW * 0.42)
        ctx.textAlign = 'left'
      })
    } else {
      mastered.forEach((w, i) => {
        const ry = curY + COL_PAD_V + COL_HEAD_H + i * ROW_H
        if (i > 0) {
          ctx.strokeStyle = 'rgba(228, 221, 204, 0.85)'
          ctx.lineWidth = 1.5
          ctx.beginPath()
          ctx.moveTo(colX + 24, ry)
          ctx.lineTo(colX + masteredW - 24, ry)
          ctx.stroke()
        }
        ctx.fillStyle = '#24342c'
        ctx.font = `700 25px ${wordFont}`
        ctx.fillText(w.text, colX + 24, ry + ROW_H / 2, masteredW * 0.54)
        ctx.fillStyle = '#5b6b62'
        ctx.font = `500 22px ${sans}`
        ctx.textAlign = 'right'
        ctx.fillText(w.meaning, colX + masteredW - 24, ry + ROW_H / 2, masteredW * 0.4)
        ctx.textAlign = 'left'
      })
    }
  }

  // Footer
  const footY = HEADER_H + SHEET_H + 40
  ctx.fillStyle = '#315648'
  ctx.font = `700 30px ${sans}`
  ctx.fillText('每天进步一点点', PAD + 8, footY)
  ctx.fillStyle = '#76857d'
  ctx.font = `500 22px ${sans}`
  ctx.fillText('芽芽单词', PAD + 8, footY + 36)

  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('导出失败'))), 'image/png'),
  )
  return URL.createObjectURL(blob)
}
