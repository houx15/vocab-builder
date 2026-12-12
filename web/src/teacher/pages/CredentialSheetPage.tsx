import { Link, useParams } from 'react-router-dom'
import { useCredentialSheet, useTeacherBase } from '../data'
import { fmtDateFull, fmtTime } from '../format'
import type { CredentialSheet } from '../types'
import { Spinner, TButton } from '../ui'
import { Icon } from '../../components/Icon'

const PRINT_CSS = `
@media print {
  @page { size: A4; margin: 10mm; }
  html, body { background: #fff !important; }
  .vb-cred-card { break-inside: avoid; box-shadow: none !important; }
}
`

/** Print-friendly account card sheet (spec 8.2). Only fresh passwords from one add/import/reset batch. */
export function CredentialSheetPage() {
  const { batchId } = useParams()
  const base = useTeacherBase()
  const q = useCredentialSheet(batchId)
  const sheet = q.data
  const back = `${base}/students`

  if (!sheet && q.loading) return <div className="paper min-h-screen pt-24"><Spinner /></div>
  if (!sheet) {
    const gone = q.errorStatus === 410
    const missing = q.errorStatus === 404
    return (
      <div className="paper flex min-h-screen items-center justify-center p-4">
        <div className="sticker max-w-md p-7 text-center">
          <h1 className="font-display text-xl font-semibold">{gone ? '账号信息已过期' : missing ? '没有可打印的账号信息' : '账号信息加载失败'}</h1>
          {!gone && !missing && q.error && <p className="mt-3 text-sm text-[#c2410c]">{q.error}</p>}
          <p className="mt-3 text-sm leading-relaxed text-ink-soft">
            为了安全，系统只临时保存新添加、导入或重置的密码，过期后无法再查看。如果学生忘记了密码，请在学生列表中「重置密码」。
          </p>
          <Link to={back} className="btn mt-5 inline-flex items-center bg-sun px-5 font-display">
            返回学生列表
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-white">
      <style>{PRINT_CSS}</style>
      <header className="sticky top-0 z-10 border-b-2 border-ink/10 bg-card/95 px-4 py-3 print:hidden">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-3">
          <Link to={back} className="font-display text-ink-soft hover:text-ink">
            ← 返回学生列表
          </Link>
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-xl font-semibold">账号信息表</h1>
            <p className="text-xs text-ink-soft">
              共 {sheet.items.length} 人 · {fmtTime(sheet.createdAt)} 生成 · <b>{fmtTime(sheet.expiresAt)} 后将无法再查看</b>（之后只能重置密码）
            </p>
          </div>
          <TButton onClick={() => downloadCsv(sheet)}>下载 CSV</TButton>
          <TButton variant="primary" onClick={() => window.print()}>
            <span className="inline-flex items-center gap-1"><Icon name="printer" size={18} />打印</span>
          </TButton>
        </div>
      </header>

      <main className="mx-auto max-w-5xl p-4 print:max-w-none print:p-0">
        <p className="mb-3 text-sm text-ink-soft print:hidden">沿虚线剪开，每位学生一张。打印预览中建议选择 A4、缩放 100%。</p>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 print:grid-cols-3 print:gap-2">
          {sheet.items.map((c) => (
            <div key={c.studentId} className="vb-cred-card rounded-2xl border-2 border-dashed border-ink/50 p-4 [overflow-wrap:anywhere] print:rounded-lg print:p-3">
              <div className="flex items-center justify-between gap-2 text-xs text-ink-soft">
                <span className="truncate">芽芽单词 · {sheet.teacherName}</span>
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2 border-ink bg-sky font-word text-[10px] font-bold text-ink print:bg-white">Aa</span>
              </div>
              <div className="mt-1 font-display text-xl font-semibold">{c.displayName}</div>
              <dl className="mt-2 space-y-1">
                <div className="flex items-baseline justify-between gap-2">
                  <dt className="shrink-0 text-xs text-ink-soft">学号</dt>
                  <dd className="font-word text-lg font-bold">{c.studentNumber}</dd>
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <dt className="shrink-0 text-xs text-ink-soft">密码</dt>
                  <dd className="font-word text-lg font-bold tracking-[0.15em]">{c.password}</dd>
                </div>
              </dl>
              <p className="mt-2 border-t border-dashed border-ink/20 pt-1.5 text-[10px] leading-snug text-ink-soft">用学号和密码登录。请妥善保管，不要告诉别人。 {fmtDateFull(sheet.createdAt)}</p>
            </div>
          ))}
        </div>
      </main>
    </div>
  )
}

function downloadCsv(sheet: CredentialSheet) {
  const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
  const body = ['student_number,display_name,password', ...sheet.items.map((c) => [c.studentNumber, c.displayName, c.password].map(esc).join(','))].join('\n')
  const url = URL.createObjectURL(new Blob(['﻿' + body], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `账号信息-${sheet.createdAt.slice(0, 10)}.csv`
  a.click()
  URL.revokeObjectURL(url)
}
