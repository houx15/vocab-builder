import { serverNow } from '../../lib/serverClock'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { ActionButton, Drawer, EmptyState, ErrorState, LoadingState } from '../../components/DesignPrimitives'
import { isSproutKind, sproutImageUrl } from '../../lib/sprout'
import { Icon } from '../../components/Icon'
import { invalidate, useContentIndex, useStudents, useTaskReport, useTeacherBase } from '../data'
import { dateInTz, elapsed, unitLabel } from '../taskFormat'
import type { TaskRecipient } from '../types'

interface SummaryStat {
  label: string
  value: string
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
      stats.push({ label: '学习', value: elapsed(s.seconds) })
    }
    if (s.newWords.length > 0) {
      stats.push({ label: '新掌握', value: `${s.newWords.length} 词` })
    }
    const heard = s.readings?.reduce((sum, item) => sum + item.heard, 0)
    if (heard) {
      stats.push({ label: '点读', value: `${heard} 句` })
    } else if (s.readUnits > 0) {
      stats.push({ label: '点读', value: `${s.readUnits} 个单元` })
    }
    const aloud = s.readings?.reduce((sum, item) => sum + (item.aloud ?? 0), 0)
    if (aloud) stats.push({ label: '跟读', value: `${aloud} 句` })
    if (s.reviewed > 0) {
      stats.push({ label: '复习', value: `${s.reviewed} 词` })
    }
    if (s.dictationAccuracy != null && s.dictationTotal > 0) {
      stats.push({ label: `听写正确率 · 已判 ${s.dictationTotal} 词`, value: `${Math.round(s.dictationAccuracy)}%` })
    }
    if (recipient.items.some(i => i.module === 'dictate' && i.pendingMark?.length)) {
      stats.push({ label: '听写', value: s.dictationTotal ? '部分待批改' : '待批改' })
    }
    return stats
  }

  return stats
}

const title = '今日打卡报告'
const footer = ['每天进步一点点', '芽芽单词']
function wordGroups(s: TaskRecipient['summary']) {
  const groups = [
    { label: '需加强', words: s?.weakWords ?? [], ink: '#963f29', bg: '#fcece7', line: '#efc9bc', tint: '#f8d9ce' },
    { label: '巩固中', words: s?.wordDetails?.filter(w => w.status === 'consolidating') ?? [], ink: '#81510a', bg: '#fff5df', line: '#eedcb4', tint: '#ffe7b2' },
    { label: '新掌握', words: s?.newWords ?? [], ink: '#315648', bg: '#edf6e6', line: '#c9dfbb', tint: '#d4ebc4' },
  ]
  return groups.filter(g => g.words.length).map(g => ({ ...g, count: `${g.words.length} 词`, split: g.label === '新掌握' && g.words.length > 12 }))
}
type Report = {
  displayName: string
  subtitle: string
  sproutSrc: string
  stats: SummaryStat[]
  groups: ReturnType<typeof wordGroups>
}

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
  const initial: TaskRecipient | undefined = !task
    ? undefined
    : requestedStudentId
      ? task.recipients.find((r) => r.studentId === requestedStudentId)
      : task.recipients[0]

  const firstReport = useTaskReport(!requestedStudentId && initial ? taskId : undefined, initial?.studentId)
  const recipient = !requestedStudentId && initial
    ? firstReport.data?.recipients.find(r => r.studentId === initial.studentId) ?? initial
    : initial

  const [now] = useState(serverNow)
  const unitIds = useMemo(() => {
    if (!task) return [] as string[]
    const set = new Set<string>()
    for (const r of task.recipients) for (const it of r.items) if (it.unitId) set.add(it.unitId)
    return [...set]
  }, [task])

  const units = unitIds.map((id) => unitLabel(idx, id))
  const heading = task?.weakWordCount
    ? '个性化听写'
    : unitIds.length <= 1
      ? (units[0]?.title ?? '学习任务')
      : `${units[0].title} 等 ${unitIds.length} 单元`

  const needsFirst = !requestedStudentId && !!initial
  const reportError = reportQ.error || (needsFirst && firstReport.error)
  const namesReady =
    (!needsFirst || (!!firstReport.data && !firstReport.loading && firstReport.fresh !== false)) &&
    !reportQ.loading &&
    !studentsQ.loading &&
    reportQ.fresh !== false &&
    studentsQ.fresh !== false &&
    !reportError &&
    !studentsQ.error &&
    !!studentsQ.data

  const safeStudentName = (studentId: string, nickname: string): string => {
    const stu = studentsById.get(studentId)
    if (!namesReady || (stu && nickname.trim() === stu.studentNumber.trim())) return '小芽同学'
    return nickname
  }

  const displayName = recipient ? safeStudentName(recipient.studentId, recipient.nickname) : '小芽同学'
  const kind = recipient?.summary?.sproutKind
  const sproutSrc = isSproutKind(kind) ? sproutImageUrl(kind, recipient?.summary?.sproutStage ?? 0) : ''
  const dateText = useMemo(() => {
    const refIso = recipient?.summary?.completedAt ?? now.toISOString()
    return new Date(refIso).toLocaleDateString('zh-CN', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    })
  }, [recipient?.summary?.completedAt, now])

  const report: Report = {
    displayName, subtitle: `${dateText} · ${heading}`, sproutSrc,
    stats: recipient ? buildSummaryStats(recipient) : [], groups: wordGroups(recipient?.summary),
  }
  const back = requestedStudentId && !missingRequestedStudent
    ? `${base}/tasks/${taskId}/students/${requestedStudentId}`
    : `${base}/tasks/${taskId}`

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

  return (
    <div className="mx-auto max-w-[660px]">
      <header className="mb-4 flex items-center justify-between gap-2">
        <Link to={back} className="inline-flex min-h-10 min-w-0 items-center gap-1.5 text-sm font-semibold text-[var(--brand)]">
          <Icon name="arrow-left" size={16} />
          <span className="truncate">返回 {requestedStudentId ? displayName : heading}</span>
        </Link>
        <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">
          {task.recipients.length > 1 && !missingRequestedStudent && (
            <select
              aria-label="选择学生"
              value={recipient?.studentId ?? ''}
              onChange={(e) => setParams({ student: e.target.value }, { replace: true })}
              className="h-10 max-w-[28vw] rounded-xl border border-[var(--line-strong)] bg-card px-3 text-sm font-semibold text-ink"
            >
              {task.recipients.map((r) => (
                <option key={r.studentId} value={r.studentId}>
                  {safeStudentName(r.studentId, r.nickname)}
                </option>
              ))}
            </select>
          )}
          {recipient && !missingRequestedStudent && (
            <ExportButton key={task.id + recipient.studentId} disabled={!namesReady} report={report}
              filename={`${title}-${heading.replace(/[/\\:*?"<>|]/g, '-').slice(0, 32)}-${dateInTz(now)}.png`} />
          )}
        </div>
      </header>

      {(reportError || studentsQ.error) && (
        <div
          role="alert"
          className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e8c6ba] bg-[var(--terra-soft)] px-4 py-2.5 text-xs font-semibold text-[var(--terra-ink)]"
        >
          <span>
            {studentsQ.error
              ? `学生名册刷新失败（${studentsQ.error}），暂不可导出报告`
              : `刷新失败（${reportError}），请重试`}
          </span>
          <ActionButton size="sm" variant="secondary" onClick={() => invalidate(`taskReport:${task.id}`, 'students:')}>
            重试
          </ActionButton>
        </div>
      )}

      {!namesReady ? (
        <div className="y-card p-6">
          <LoadingState rows={2} label="正在加载打卡报告…" />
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
        <ReportCard {...report} />
      ) : (
        <div className="y-card p-6">
          <EmptyState title="暂无可导出的学生报告" />
        </div>
      )}
    </div>
  )
}

function ExportButton({ report, disabled, filename }: { report: Report; disabled: boolean; filename: string }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [file, setFile] = useState<{ url: string; image: File }>()
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  useEffect(() => () => { if (file) URL.revokeObjectURL(file.url) }, [file])

  async function generate() {
    if (disabled || busy) return
    setBusy(true)
    setError('')
    try {
      const blob = await renderCheckinReportPng(report)
      if (!mounted.current) return
      const image = new File([blob], filename, { type: 'image/png' })
      const url = URL.createObjectURL(blob)
      if (window.matchMedia?.('(max-width: 639px), (pointer: coarse)').matches) {
        setFile({ url, image })
      } else {
        const a = document.createElement('a')
        a.href = url
        a.download = filename
        a.click()
        window.setTimeout(() => URL.revokeObjectURL(url), 30000)
      }
    } catch {
      setError('图片导出失败，请重试。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="relative">
      <ActionButton variant="primary" disabled={disabled || busy} aria-busy={busy} onClick={() => void generate()}>
        <Icon name="share" size={16} />{busy ? '正在导出…' : '导出图片'}
      </ActionButton>
      {error && !file && <p role="alert" className="absolute right-0 z-10 w-48 rounded-lg bg-card p-2 text-sm text-[var(--terra-ink)] shadow">{error}</p>}
      <Drawer open={!!file} title="报告图片" onClose={() => { setFile(undefined); setError('') }}>
        {file && <>
          <div className="mb-3 flex gap-3">
            <a className="y-btn y-btn-primary" href={file.url} download={file.image.name}>保存图片</a>
            {navigator.canShare?.({ files: [file.image] }) && <ActionButton onClick={() => {
              void navigator.share({ files: [file.image] }).catch(e => {
                if (e.name !== 'AbortError') setError('分享失败，可以先保存图片。')
              })
            }}>分享</ActionButton>}
          </div>
          {error && <p role="alert">{error}</p>}
          <img src={file.url} alt="已导出的报告" className="w-full" />
        </>}
      </Drawer>
    </div>
  )
}

function ReportCard({ displayName, subtitle, sproutSrc, stats, groups }: Report) {
  return (
    <article data-testid="report-card-preview" className="mx-auto w-full max-w-[560px] rounded-[26px] border border-[#d7e2cb] bg-[#edf2e2] p-3 text-[#315648] shadow-sm [overflow-wrap:anywhere] sm:p-6">
      <header className="mb-4 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="inline-block rounded-full bg-[#f2cf74] px-4 py-1 text-[13px] font-bold">{title}</h1>
          <div className="mt-2 text-[23px] font-bold leading-snug sm:text-[27px]">{displayName}</div>
          <div className="mt-1 text-[13px] text-[#5b6b62]">{subtitle}</div>
        </div>
        {sproutSrc && <img src={sproutSrc} alt="" className="size-16 shrink-0 rounded-full bg-[#f9f6e8] object-contain p-1.5 sm:size-[76px]" />}
      </header>
      {!!(stats.length || groups.length) && <div className="rounded-[17px] border border-[#e4ddcc] bg-[#fffdf8] p-2.5 sm:p-[18px]">
        {!!stats.length && <dl className={`flex flex-wrap gap-y-3 tabular-nums ${groups.length ? 'mb-3.5 border-b border-[#e4ddcc] pb-4' : ''}`}>
          {stats.map(st => <div key={st.label} className={`flex-1 sm:min-w-0 ${stats.length === 4 ? 'min-w-1/2' : 'min-w-[33%]'}`}>
            <dt className="text-[13px] font-semibold text-[#64756b]">{st.label}</dt>
            <dd className="mt-1 text-base font-bold sm:text-[18px]">{st.value}</dd>
          </div>)}
        </dl>}
        <div className={`grid gap-2 sm:gap-3 ${groups.length < 2 ? '' : groups.at(-1)?.split ? 'grid-cols-2 sm:grid-cols-[35fr_65fr]' : 'grid-cols-2'}`}>
          {groups.map((g, i) => (
            <section key={g.label} style={{ color: g.ink, background: g.bg, borderColor: g.line }}
              className={`min-w-0 rounded-xl border p-2 sm:p-3 ${groups.length === 3 && i === 2 ? 'col-start-2 row-start-1 row-span-2' : ''}`}>
              <h2 className="mb-2 flex flex-wrap justify-between gap-1 text-sm font-bold"><span>{g.label}</span><span>{g.count}</span></h2>
              <dl className={g.split ? 'grid gap-x-3 sm:grid-cols-2' : ''}>
                {g.words.map((w, index) => (
                  <div key={index} className="flex flex-wrap items-baseline justify-between gap-x-1 border-b border-black/5 py-1 text-sm last:border-0">
                    <dt className="rounded-md px-1 font-word font-bold" style={{ background: g.tint }}>{w.text}</dt>
                    <dd className="text-[13px] text-[#5b6b62]">{w.meaning}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>}
      <footer className="mt-4 px-1 font-bold">{footer[0]}<div className="text-xs font-normal text-[#64756b]">{footer[1]}</div></footer>
    </article>
  )
}

async function renderCheckinReportPng({ displayName, subtitle, sproutSrc, stats: summaryStats, groups }: Report): Promise<Blob> {
  const sprout = sproutSrc ? await loadImage(sproutSrc) : null
  await document.fonts?.ready
  const W = 1080
  const PAD = 48
  const SHEET_X = PAD
  const SHEET_W = W - PAD * 2
  const INNER_PAD = 36
  const INNER_X = SHEET_X + INNER_PAD
  const INNER_W = SHEET_W - INNER_PAD * 2
  const GAP = 24

  const ROW_H = 54
  const columns = groups.map((group, i) => {
    const right = i === groups.length - 1 && i > 0
    const leftWidth = groups.length === 1 ? INNER_W : Math.round((INNER_W - GAP) * (groups.at(-1)?.split ? 0.35 : 0.5))
    const x = right ? INNER_X + leftWidth + GAP : INNER_X
    const width = right ? INNER_W - leftWidth - GAP : leftWidth
    const height = 104 + Math.ceil(group.words.length / (group.split ? 2 : 1)) * ROW_H
    return { group, x, width, height }
  })
  const leftHeight = columns.length === 3 ? columns[0].height + GAP + columns[1].height : 0
  const wordBlockH = Math.max(leftHeight, ...columns.map(c => c.height))
  const HEADER_H = 264
  const perRow = summaryStats.length > 4 ? Math.ceil(summaryStats.length / 2) : summaryStats.length
  const KPI_H = summaryStats.length > 0 ? Math.ceil(summaryStats.length / perRow) * 128 : 0
  const SHEET_H = !KPI_H && !wordBlockH ? 0 : INNER_PAD * 2 + KPI_H + (KPI_H > 0 && wordBlockH > 0 ? 28 : 0) + wordBlockH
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
  ctx.fillText(title, PAD + 34, 70)

  // Pupil name + subtitle
  ctx.fillStyle = '#315648'
  ctx.font = `700 54px ${sans}`
  ctx.fillText(displayName, PAD, 148, W - PAD * 2 - 190)

  ctx.fillStyle = '#5b6b62'
  ctx.font = `500 26px ${wordFont}`
  ctx.fillText(subtitle, PAD, 206, W - PAD * 2 - 190)

  // Real pupil sprout circle
  const circleSize = 152
  const cx = W - PAD - circleSize
  const cy = 58
  if (sprout) {
    rr(cx, cy, circleSize, circleSize, circleSize / 2, '#f9f6e8')
    ctx.drawImage(sprout, cx + 14, cy + 14, circleSize - 28, circleSize - 28)
  }

  // Main white sheet
  if (SHEET_H) rr(SHEET_X, HEADER_H, SHEET_W, SHEET_H, 34, '#fffdf8', '#e4ddcc')

  let curY = HEADER_H + INNER_PAD

  // Summary KPI row (only existing numbers)
  if (summaryStats.length > 0) {
    const colW = INNER_W / perRow
    summaryStats.forEach((st, i) => {
      const x = INNER_X + (i % perRow) * colW
      const y = curY + Math.floor(i / perRow) * 128
      ctx.fillStyle = '#76857d'
      ctx.font = `600 24px ${sans}`
      ctx.fillText(st.label, x, y + 22, colW - 12)
      ctx.fillStyle = '#315648'
      ctx.font = `700 38px ${sans}`
      ctx.fillText(st.value, x, y + 72, colW - 12)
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

  columns.forEach(({ group: g, x, width, height }, i) => {
    const stacked = columns.length === 3 && i < 2
    const y = curY + (stacked && i === 1 ? columns[0].height + GAP : 0)
    rr(x, y, width, stacked ? height : wordBlockH, 24, g.bg, g.line)
    ctx.fillStyle = g.ink
    ctx.font = `700 26px ${sans}`
    ctx.fillText(g.label, x + 24, y + 42)
    ctx.textAlign = 'right'
    ctx.fillText(g.count, x + width - 24, y + 42)
    ctx.textAlign = 'left'
    const cell = g.split ? (width - 48 - 28) / 2 : width - 48
    g.words.forEach((w, index) => {
      const sx = x + 24 + (g.split ? index % 2 * (cell + 28) : 0)
      const row = Math.floor(index / (g.split ? 2 : 1))
      const ry = y + 80 + row * ROW_H
      if (row) {
        ctx.fillStyle = g.line
        ctx.fillRect(sx, ry, cell, 1.5)
      }
      ctx.font = `700 25px ${wordFont}`
      const textWidth = Math.min(ctx.measureText(w.text).width, cell * 0.52)
      rr(sx, ry + 6, textWidth + 16, ROW_H - 12, 10, g.tint)
      ctx.fillStyle = g.ink
      ctx.fillText(w.text, sx + 8, ry + ROW_H / 2, textWidth)
      ctx.fillStyle = '#5b6b62'
      ctx.font = `500 22px ${sans}`
      ctx.textAlign = 'right'
      ctx.fillText(w.meaning, sx + cell, ry + ROW_H / 2, cell - textWidth - 24)
      ctx.textAlign = 'left'
    })
  })

  // Footer
  const footY = HEADER_H + SHEET_H + 40
  ctx.fillStyle = '#315648'
  ctx.font = `700 30px ${sans}`
  ctx.fillText(footer[0], PAD + 8, footY)
  ctx.fillStyle = '#76857d'
  ctx.font = `500 22px ${sans}`
  ctx.fillText(footer[1], PAD + 8, footY + 36)

  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('导出失败'))), 'image/png'),
  )
  return blob
}
