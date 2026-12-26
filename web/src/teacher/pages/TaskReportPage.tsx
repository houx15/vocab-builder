import { useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { ActionButton, EmptyState, ErrorState, LoadingState, MODULE_META, StatusChip, type ModuleKey } from '../../components/DesignPrimitives'
import { Icon } from '../../components/Icon'
import { useTeacherAuth } from '../auth'
import { changeTask, invalidate, useAction, useContentIndex, useStudents, useTaskReport, useTeacherBase } from '../data'
import { dateInTz, fmtDue, fmtMinutes, fmtPct, unitLabel } from '../taskFormat'
import type { LearningTask, TaskRecipient } from '../types'
import { Modal, Notice, TButton } from '../ui'

interface BrandPrefs {
  shop: string
  message: string
  qr: string
}

function readBrandPrefs(key: string): BrandPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? 'null')
    return {
      shop: typeof raw?.shop === 'string' ? raw.shop.slice(0, 24) : '芽芽单词',
      message: typeof raw?.message === 'string' ? raw.message.slice(0, 40) : '每天一点点，看见芽慢慢长大',
      qr: typeof raw?.qr === 'string' && /^data:image\/png;base64,[a-zA-Z0-9+/]+=*$/.test(raw.qr) ? raw.qr : '',
    }
  } catch {
    return { shop: '芽芽单词', message: '每天一点点，看见芽慢慢长大', qr: '' }
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = src
  })
}

async function prepareQrImage(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('请选择 PNG、JPG 或 WebP 图片。')
  if (file.size > 5 * 1024 * 1024) throw new Error('图片超过 5 MB，请裁剪后再试。')
  const url = URL.createObjectURL(file)
  try {
    const img = await loadImage(url)
    const side = Math.max(img.naturalWidth, img.naturalHeight)
    if (!side) throw new Error()
    const scale = Math.min(1, 360 / side)
    const c = document.createElement('canvas')
    c.width = Math.max(1, Math.round(img.naturalWidth * scale))
    c.height = Math.max(1, Math.round(img.naturalHeight * scale))
    const ctx = c.getContext('2d')!
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, c.width, c.height)
    ctx.drawImage(img, 0, 0, c.width, c.height)
    return c.toDataURL('image/png')
  } catch {
    throw new Error('二维码图片无法打开，请换一张清晰图片。')
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function TaskReportPage() {
  const { taskId } = useParams()
  const [params, setParams] = useSearchParams()
  const base = useTeacherBase()
  const user = useTeacherAuth((s) => s.session?.user)
  const brandKey = user?.id ? `vb.report.brand.${user.id}` : 'vb.report.brand'

  const reportQ = useTaskReport(taskId)
  const studentsQ = useStudents()
  const idx = useContentIndex().data
  const task = reportQ.data
  const act = useAction()

  const studentNumById = useMemo(
    () => new Map((studentsQ.data?.items ?? []).map((s) => [s.id, s.studentNumber])),
    [studentsQ.data],
  )

  // Finding 7: if ?student= is explicitly requested and missing (e.g. deleted student), NEVER substitute another child!
  const requestedStudentId = params.get('student')
  const missingRequestedStudent =
    !!task && !!requestedStudentId && !task.recipients.some((r) => r.studentId === requestedStudentId)
  const recipient: TaskRecipient | undefined = !task
    ? undefined
    : requestedStudentId
      ? task.recipients.find((r) => r.studentId === requestedStudentId)
      : task.recipients[0]

  const [now] = useState(() => new Date())
  // Keep child's name shown initially per Evie's approved drawing, with 隐藏姓名 toggle beside it
  const [anonymous, setAnonymous] = useState(false)
  // Gate 5: track drafts per studentId so typing while saving or switching pupils never loses text.
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({})
  const [savingNoteFor, setSavingNoteFor] = useState<string | null>(null)
  const [brand, setBrand] = useState<BrandPrefs>(() => readBrandPrefs(brandKey))
  const [brandOpen, setBrandOpen] = useState(false)
  const [savedMsg, setSavedMsg] = useState<string | null>(null)

  const unitIds = useMemo(() => {
    if (!task) return [] as string[]
    const set = new Set<string>()
    for (const r of task.recipients) for (const it of r.items) set.add(it.unitId)
    return [...set]
  }, [task])

  if (reportQ.error && !task) return <ErrorState message={reportQ.error} onRetry={() => invalidate(`taskReport:${taskId}`)} />
  if (!task) return <LoadingState rows={3} />

  const units = unitIds.map(id => unitLabel(idx, id))
  const books = [...new Set(units.map(u => u.bookName).filter(Boolean))].join('、')
  const heading = unitIds.length <= 1 ? (units[0]?.title ?? '学习任务') : `${units[0].title} 等 ${unitIds.length} 单元`
  const due = fmtDue(task.dueAt)
  const rawDraft = recipient ? noteDrafts[recipient.studentId] : undefined
  const currentNote = rawDraft ?? recipient?.note ?? ''

  // Cause A: Report with names (card, export, print, follow-up list) waits until BOTH report and roster arrived fresh.
  const namesReady =
    !reportQ.loading &&
    !studentsQ.loading &&
    reportQ.fresh !== false &&
    studentsQ.fresh !== false &&
    !reportQ.error &&
    !studentsQ.error &&
    !!studentsQ.data
  // Keep card & note textarea mounted during background refresh triggered by saving a note (when roster is already loaded cleanly).
  const showVerifiedCard = namesReady || (!!savingNoteFor && !!studentsQ.data && !studentsQ.error && !reportQ.error)

  const isNumberNickname = (studentId: string, nickname: string): boolean => {
    const num = studentNumById.get(studentId)
    return !!num && nickname.trim() === num.trim()
  }

  const safeStudentName = (studentId: string, nickname: string, hide = false): string => {
    if (!showVerifiedCard || hide || isNumberNickname(studentId, nickname)) return '小芽同学'
    return nickname
  }

  const nicknameIsNumber = !!recipient && isNumberNickname(recipient.studentId, recipient.nickname)
  const displayName = recipient ? safeStudentName(recipient.studentId, recipient.nickname, anonymous) : '小芽同学'

  const saveNote = async () => {
    if (!recipient) return
    const sentStudentId = recipient.studentId
    const sentDraft = currentNote
    setSavingNoteFor(sentStudentId)
    try {
      const res = await act.run(() => changeTask(task.id, { note: sentDraft.trim(), studentId: sentStudentId }))
      if (res) {
        // Gate 5: only clear this pupil's draft if it still equals what was saved; keep any further typing or other pupils' drafts!
        setNoteDrafts((prev) => {
          if (prev[sentStudentId] !== sentDraft) return prev
          const next = { ...prev }
          delete next[sentStudentId]
          return next
        })
        setSavedMsg('寄语已保存')
      }
    } finally {
      setSavingNoteFor((cur) => (cur === sentStudentId ? null : cur))
    }
  }

  const saveBrand = (next: BrandPrefs) => {
    setBrand(next)
    try {
      localStorage.setItem(brandKey, JSON.stringify(next))
    } catch {
      // ignore storage quota
    }
    setBrandOpen(false)
  }

  // Finding 7: exported filename NEVER contains the child's name; wait until report & roster are fresh
  const downloadParentPng = async () => {
    if (!recipient || !namesReady) return
    const url = await renderParentCardPng({ task, recipient, heading, displayName, note: currentNote, brand })
    const safeHeading = heading.replace(/[/\\:*?"<>|]/g, '-').slice(0, 32)
    const a = document.createElement('a')
    a.href = url
    a.download = `芽芽学习单-${safeHeading}-${dateInTz(now)}.png`
    a.click()
    URL.revokeObjectURL(url)
  }

  const behindSet = new Set(task.behind)
  const followUps = task.recipients.filter((r) => behindSet.has(r.studentId) || r.items.some((i) => (i.pendingMark?.length ?? 0) > 0))

  return (
    <div>
      <Link to={`${base}/tasks/${task.id}`} className="print-hide mb-2 inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--brand)] hover:underline">
        <Icon name="arrow-left" size={15} />
        返回 {heading}
      </Link>

      <header className="print-hide mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[24px] font-bold text-ink">分享学情报告</h1>
        <div className="flex flex-wrap items-center gap-2">
          <ActionButton disabled={!namesReady} onClick={() => window.print()}>
            <Icon name="printer" size={16} />
            打印班级简报
          </ActionButton>
          {recipient && (
            <ActionButton variant="primary" disabled={!namesReady} onClick={() => void downloadParentPng()}>
              <Icon name="share" size={16} />
              保存家长长图
            </ActionButton>
          )}
        </div>
      </header>

      {(reportQ.error || studentsQ.error) && (
        <div role="alert" className="print-hide mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e8c6ba] bg-[var(--terra-soft)] px-4 py-2.5 text-xs font-semibold text-[var(--terra-ink)]">
          <span>
            {studentsQ.error
              ? `学生名册刷新失败（${studentsQ.error}），为保护学号隐私暂不可导出或打印`
              : `刷新失败（${reportQ.error}），请重试后再导出`}
          </span>
          <ActionButton size="sm" variant="secondary" onClick={() => invalidate(`taskReport:${task.id}`, 'students:')}>
            重试
          </ActionButton>
        </div>
      )}

      {savedMsg && (
        <Notice tone="success" className="print-hide mb-3 flex items-center justify-between">
          <span>{savedMsg}</span>
          <button type="button" onClick={() => setSavedMsg(null)} className="text-xs font-semibold underline">知道了</button>
        </Notice>
      )}
      {act.error && <div className="print-hide mb-3"><ErrorState message={act.error} /></div>}

      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[420px_1fr]">
        {/* Left: Parent card */}
        <section className="print-hide">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-[var(--brand)]">发给家长 · 个人学习单</span>
            <div className="flex items-center gap-2">
              {task.recipients.length > 1 && !missingRequestedStudent && (
                <select
                  aria-label="选择学生"
                  value={recipient?.studentId ?? ''}
                  onChange={(e) => {
                    setParams({ student: e.target.value }, { replace: true })
                  }}
                  className="h-8 rounded-lg border border-[var(--line-strong)] bg-card px-2 text-xs font-semibold text-ink"
                >
                  {task.recipients.map((r) => (
                    <option key={r.studentId} value={r.studentId}>
                      {safeStudentName(r.studentId, r.nickname)}
                    </option>
                  ))}
                </select>
              )}
              {recipient && !nicknameIsNumber && (
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--ink-soft)]">
                  <input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} />
                  隐藏姓名
                </label>
              )}
            </div>
          </div>

          {!showVerifiedCard ? (
            <div className="y-card p-6">
              <LoadingState rows={2} label={studentsQ.error ? '等待学生名册加载完成…' : '正在核对最新报告与名册…'} />
            </div>
          ) : missingRequestedStudent ? (
            <div className="y-card p-6">
              <EmptyState
                icon="students"
                title="找不到该学生的学习单"
                detail="该学生可能已被移除或不在本次任务名单中，不会代换为其他学生。"
                action={
                  <ActionButton variant="secondary" onClick={() => setParams({}, { replace: true })}>
                    查看本任务其他学生
                  </ActionButton>
                }
              />
            </div>
          ) : recipient ? (
            <div className="rounded-[26px] border border-[#d7e2cb] bg-[var(--meadow)] p-5 shadow-sm">
              <div className="mb-3 flex items-center justify-between">
                <span className="rounded-full bg-[var(--sun)] px-3 py-1 text-xs font-bold text-[var(--brand)]">
                  {now.toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: 'long', day: 'numeric' })}
                </span>
                <StatusChip tone="done" icon="leaf" className="tabular-nums">
                  +{recipient.stats.leaves} 叶片
                </StatusChip>
              </div>

              <div className="mb-4 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="truncate text-[22px] font-bold leading-snug text-[var(--brand)]">{displayName}的学习单</div>
                  <div className="font-word text-xs text-[var(--ink-soft)]">{heading}</div>
                </div>
                <div className="grid h-20 w-20 shrink-0 place-items-center rounded-full bg-[#f9f6e8]">
                  <img src="/art/sprouts/sprout1-100.webp" alt="" className="h-16 w-16 object-contain" />
                </div>
              </div>

              <div className="rounded-[20px] bg-card p-4 shadow-xs">
                <div className="mb-3 grid grid-cols-3 gap-2 border-b border-[var(--line)] pb-3 text-center tabular-nums">
                  <div>
                    <div className="text-[11px] text-[var(--ink-muted)]">作答用时</div>
                    <div className="mt-0.5 text-[17px] font-bold text-[var(--brand)]">{fmtMinutes(recipient.stats.responseMs)}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[var(--ink-muted)]">练习单词</div>
                    <div className="mt-0.5 text-[17px] font-bold text-[var(--brand)]">{recipient.stats.words.length} 词</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[var(--ink-muted)]">正确率</div>
                    <div className="mt-0.5 text-[17px] font-bold text-[var(--brand)]">{fmtPct(recipient.stats.accuracy)}</div>
                  </div>
                </div>

                {/* Module completion chips */}
                <div className="mb-3 flex flex-wrap gap-1.5">
                  {(['read', 'learn', 'dictate'] as ModuleKey[]).map((m) => {
                    const items = recipient.items.filter((i) => i.module === m)
                    if (items.length === 0) return null
                    const done = items.every((i) => !!i.completedAt)
                    return (
                      <span
                        key={m}
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          done ? 'bg-[var(--leaf-soft)] text-[#2b6427]' : 'bg-[var(--slate-soft)] text-[var(--ink-soft)]'
                        }`}
                      >
                        <Icon name={done ? 'check-circle' : 'empty-circle'} size={13} />
                        {MODULE_META[m].label} {done ? '已完成' : '未完成'}
                      </span>
                    )
                  })}
                </div>

                {/* Practiced words */}
                {recipient.stats.words.length > 0 && (
                  <div className="mb-3">
                    <div className="mb-1.5 text-xs font-semibold text-[var(--ink-soft)]">{recipient.stats.words.length > 18 ? '本次练过的词（节选）' : '本次练过的词'}</div>
                    <div className="flex flex-wrap gap-1.5">
                      {recipient.stats.words.slice(0, 18).map((w) => {
                        const wrong = recipient.stats.wrongWords.some((x) => x.unitId === w.unitId && x.wordId === w.wordId)
                        return (
                          <span
                            key={`${w.unitId}:${w.wordId}`}
                            className={`rounded-lg px-2 py-0.5 font-word text-xs font-bold ${
                              wrong ? 'bg-[var(--terra-soft)] text-[var(--terra-ink)]' : 'bg-[#f2f6ec] text-[var(--brand)]'
                            }`}
                          >
                            {w.word}
                          </span>
                        )
                      })}
                    </div>
                  </div>
                )}

                {/* Teacher note */}
                <div className="rounded-xl bg-[#faf6eb] p-2.5">
                  <textarea
                    rows={2}
                    maxLength={120}
                    placeholder="写一句给家长的话（可选）"
                    value={currentNote}
                    onChange={(e) => {
                      const sid = recipient.studentId
                      const val = e.target.value
                      setNoteDrafts((prev) => ({ ...prev, [sid]: val }))
                    }}
                    className="w-full resize-none bg-transparent text-xs leading-relaxed text-ink outline-none placeholder:text-[var(--ink-muted)]"
                  />
                  {rawDraft !== undefined && rawDraft !== recipient.note && (
                    <div className="mt-1 flex justify-end">
                      <ActionButton size="sm" variant="soft" disabled={act.busy} onClick={() => void saveNote()}>
                        保存寄语
                      </ActionButton>
                    </div>
                  )}
                </div>
              </div>

              <div className="mt-3.5 flex items-center justify-between gap-2 px-1">
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-bold text-[var(--brand)]">{brand.shop}</div>
                  <div className="truncate text-[11px] text-[var(--ink-soft)]">{brand.message}</div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {brand.qr && (
                    <img src={brand.qr} alt="落款二维码" className="h-12 w-12 rounded-lg border border-[#d7e2cb] bg-white object-contain p-0.5" />
                  )}
                  <button type="button" onClick={() => setBrandOpen(true)} className="text-xs font-semibold text-[var(--brand)] underline-offset-4 hover:underline">
                    落款
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </section>

        {/* Right: Colleague / Class brief (printable!) */}
        <section>
          <div className="print-hide mb-2 text-xs font-bold text-[var(--brand)]">发给同事 / 教研组 · 班级任务简报</div>
          <div className="y-card p-6">
            <div className="mb-4 flex flex-wrap items-start justify-between gap-2 border-b border-[var(--line)] pb-4">
              <div>
                <div className="text-xs font-bold tracking-wider text-[var(--brand)]">
                  {task.groupName ? `${task.groupName} · 单元学情简报` : '单元学情简报'}
                </div>
                <h2 className="mt-0.5 font-word text-[21px] font-bold text-ink">{heading}</h2>
                <div className="mt-0.5 text-xs text-[var(--ink-soft)] tabular-nums">
                  {books ? `${books} · ` : ''}
                  {task.total} 名学生 · 统计于 {now.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                </div>
              </div>
              <StatusChip tone="brand">{due.short}</StatusChip>
            </div>

            <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4 tabular-nums">
              <div className="rounded-xl bg-[#f8f5ec] px-3.5 py-2.5">
                <span className="block text-[11.5px] text-[var(--ink-soft)]">任务完成</span>
                <b className="mt-0.5 block text-[20px] text-ink">{task.done} / {task.total}</b>
              </div>
              <div className="rounded-xl bg-[#f8f5ec] px-3.5 py-2.5">
                <span className="block text-[11.5px] text-[var(--ink-soft)]">综合正确率</span>
                <b className="mt-0.5 block text-[20px] text-[var(--brand)]">{fmtPct(task.stats.accuracy)}</b>
              </div>
              <div className="rounded-xl bg-[#f8f5ec] px-3.5 py-2.5">
                <span className="block text-[11.5px] text-[var(--ink-soft)]">累计作答用时</span>
                <b className="mt-0.5 block text-[20px] text-ink">{fmtMinutes(task.stats.responseMs)}</b>
              </div>
              <div className="rounded-xl bg-[#f8f5ec] px-3.5 py-2.5">
                <span className="block text-[11.5px] text-[var(--ink-soft)]">待复核听写</span>
                <b className="mt-0.5 block text-[20px] text-[var(--sun-ink)]">{task.pendingMark.length} 份</b>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              <div>
                <h3 className="mb-2 text-[13.5px] font-bold text-ink">高频错词</h3>
                {task.mistakes.length === 0 ? (
                  <p className="text-xs text-[var(--ink-muted)]">暂无错词</p>
                ) : (
                  <ul className="divide-y divide-[#f0eadc]">
                    {task.mistakes.slice(0, 6).map((m) => (
                      <li key={`${m.unitId}:${m.wordId}`} className="flex items-center justify-between py-2 text-[13px]">
                        <span>
                          <b className="font-word">{m.word}</b>
                          <span className="ml-1.5 text-xs text-[var(--ink-soft)]">{m.meaning}</span>
                        </span>
                        <StatusChip tone="warn" className="tabular-nums">{m.studentIds.length} 人错</StatusChip>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div>
                <h3 className="mb-2 text-[13.5px] font-bold text-ink">需跟进学生</h3>
                {!showVerifiedCard ? (
                  <p className="text-xs text-[var(--ink-muted)]">正在核对最新名册…</p>
                ) : followUps.length === 0 ? (
                  <p className="text-xs text-[var(--ink-muted)]">全员已完成且无需复核</p>
                ) : (
                  <ul className="divide-y divide-[#f0eadc]">
                    {followUps.slice(0, 8).map((r) => {
                      const pending = r.items.some((i) => (i.pendingMark?.length ?? 0) > 0)
                      const status = pending ? '听写待复核' : r.items.every((i) => i.done === 0 && !i.quizDone && !i.completedAt) ? '未开始' : '进行中'
                      return (
                        <li key={r.studentId} className="flex items-center justify-between py-2 text-[13px]">
                          <span className="font-semibold text-ink">{safeStudentName(r.studentId, r.nickname)}</span>
                          <span className="text-xs text-[var(--ink-soft)]">{status}</span>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            </div>
          </div>
        </section>
      </div>

      <BrandDialog open={brandOpen} initial={brand} onClose={() => setBrandOpen(false)} onSave={saveBrand} />
    </div>
  )
}

function BrandDialog({ open, initial, onClose, onSave }: { open: boolean; initial: BrandPrefs; onClose: () => void; onSave: (b: BrandPrefs) => void }) {
  const [shop, setShop] = useState(initial.shop)
  const [message, setMessage] = useState(initial.message)
  const [qr, setQr] = useState(initial.qr)
  const [qrErr, setQrErr] = useState<string | null>(null)

  const onFile = async (file: File | undefined) => {
    if (!file) return
    setQrErr(null)
    try {
      const dataUrl = await prepareQrImage(file)
      setQr(dataUrl)
    } catch (e) {
      setQrErr(e instanceof Error ? e.message : '图片处理失败')
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="编辑家长卡落款"
      footer={
        <>
          <TButton onClick={onClose}>取消</TButton>
          <TButton variant="primary" onClick={() => onSave({ shop: shop.trim() || '芽芽单词', message: message.trim(), qr })}>
            保存
          </TButton>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-sm font-semibold">
          <span>教室 / 老师落款</span>
          <input value={shop} onChange={(e) => setShop(e.target.value)} maxLength={24} className="h-10 rounded-xl border border-[var(--line-strong)] bg-white px-3 text-sm" />
        </label>
        <label className="flex flex-col gap-1 text-sm font-semibold">
          <span>底部寄语</span>
          <input value={message} onChange={(e) => setMessage(e.target.value)} maxLength={40} className="h-10 rounded-xl border border-[var(--line-strong)] bg-white px-3 text-sm" />
        </label>
        <div className="flex flex-col gap-1.5 text-sm font-semibold">
          <span>二维码（可选，印在长图右下角）</span>
          <div className="flex items-center gap-3">
            {qr && (
              <img src={qr} alt="二维码预览" className="h-16 w-16 rounded-xl border border-[var(--line)] bg-white object-contain p-1" />
            )}
            <label className="y-btn y-btn-secondary y-btn-sm cursor-pointer">
              {qr ? '更换二维码' : '上传二维码'}
              <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => void onFile(e.target.files?.[0])} />
            </label>
            {qr && (
              <button type="button" onClick={() => setQr('')} className="text-xs font-semibold text-[var(--terra-ink)] hover:underline">
                移除
              </button>
            )}
          </div>
          {qrErr && <p className="text-xs font-normal text-[var(--terra-ink)]">{qrErr}</p>}
        </div>
      </div>
    </Modal>
  )
}

async function renderParentCardPng({
  recipient,
  heading,
  displayName,
  note,
  brand,
}: {
  task: LearningTask
  recipient: TaskRecipient
  heading: string
  displayName: string
  note: string
  brand: BrandPrefs
}): Promise<string> {
  const [sprout, qrImg] = await Promise.all([
    loadImage('/art/sprouts/sprout1-100.webp').catch(() => null),
    brand.qr ? loadImage(brand.qr).catch(() => null) : Promise.resolve(null),
  ])

  const W = 1080
  const words = recipient.stats.words.slice(0, 18)
  const wordRows = Math.max(1, Math.ceil(words.length / 4))
  const H = 980 + wordRows * 68 + (note ? 120 : 0) + (qrImg ? 40 : 0)
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')!
  const sans = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif'

  const rr = (x: number, y: number, w: number, h: number, r: number, fill: string) => {
    ctx.fillStyle = fill
    ctx.beginPath()
    ctx.roundRect(x, y, w, h, r)
    ctx.fill()
  }

  rr(0, 0, W, H, 0, '#edf2e2')
  rr(64, 56, 300, 56, 28, '#f2cf74')
  ctx.fillStyle = '#315648'
  ctx.font = `700 28px ${sans}`
  ctx.textBaseline = 'middle'
  ctx.fillText(new Date().toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: 'long', day: 'numeric' }), 92, 84)

  ctx.fillStyle = '#315648'
  ctx.font = `700 64px ${sans}`
  ctx.fillText(`${displayName}的学习单`, 64, 186, 720)
  ctx.fillStyle = '#5b6b62'
  ctx.font = `600 32px Andika, ${sans}`
  ctx.fillText(heading, 64, 246, 720)

  if (sprout) {
    rr(806, 62, 206, 206, 103, '#f9f6e8')
    ctx.drawImage(sprout, 822, 78, 174, 174)
  }

  const footH = qrImg ? 176 : 126
  const cardH = H - 304 - footH - 24
  rr(48, 304, W - 96, cardH, 42, '#fffdf8')

  const kpis = [
    ['作答用时', fmtMinutes(recipient.stats.responseMs)],
    ['练习单词', `${recipient.stats.words.length} 词`],
    ['正确率', fmtPct(recipient.stats.accuracy)],
  ]
  kpis.forEach(([k, v], i) => {
    const cx = 200 + i * 340
    ctx.textAlign = 'center'
    ctx.fillStyle = '#76857d'
    ctx.font = `600 26px ${sans}`
    ctx.fillText(k, cx, 366)
    ctx.fillStyle = '#315648'
    ctx.font = `700 48px Fredoka, ${sans}`
    ctx.fillText(v, cx, 424)
  })
  ctx.textAlign = 'left'

  let y = 516
  ctx.fillStyle = '#5b6b62'
  ctx.font = `700 28px ${sans}`
  ctx.fillText(recipient.stats.words.length > words.length ? '本次练过的词（节选）' : '本次练过的词', 92, y)
  y += 42
  let x = 92
  ctx.font = `700 30px Andika, ${sans}`
  for (const w of words) {
    const wrong = recipient.stats.wrongWords.some((item) => item.unitId === w.unitId && item.wordId === w.wordId)
    const tw = Math.ceil(ctx.measureText(w.word).width) + 44
    if (x + tw > W - 92) {
      x = 92
      y += 66
    }
    rr(x, y - 24, tw, 50, 16, wrong ? '#fcece7' : '#f2f6ec')
    ctx.fillStyle = wrong ? '#963f29' : '#315648'
    ctx.fillText(w.word, x + 22, y + 2)
    x += tw + 14
  }

  if (note) {
    const ny = y + 66
    rr(92, ny, W - 184, 96, 22, '#faf6eb')
    ctx.fillStyle = '#24342c'
    ctx.font = `500 26px ${sans}`
    ctx.fillText(note, 118, ny + 48, W - 236)
  }

  const maxFootTextW = qrImg ? W - 280 : W - 136
  ctx.fillStyle = '#315648'
  ctx.font = `700 32px ${sans}`
  ctx.fillText(brand.shop, 68, H - (qrImg ? 104 : 76), maxFootTextW)
  ctx.fillStyle = '#5b6b62'
  ctx.font = `500 24px ${sans}`
  ctx.fillText(brand.message, 68, H - (qrImg ? 60 : 36), maxFootTextW)

  if (qrImg) {
    rr(W - 196, H - 168, 136, 136, 16, '#ffffff')
    ctx.drawImage(qrImg, W - 188, H - 160, 120, 120)
  }

  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('导出失败'))), 'image/png'),
  )
  return URL.createObjectURL(blob)
}
