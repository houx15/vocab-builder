import { useRef, useState } from 'react'
import { ApiFailure } from '../../lib/api'
import { booksOf, errMessage, importStudents, useContentIndex, useGroups } from '../data'
import { BookChips, GroupChips } from '../pickers'
import type { StudentImportResult } from '../types'
import { Modal, Notice, TButton, tdCls, thCls } from '../ui'

const TEMPLATE = 'student_number,display_name,password\n20260209,林小雨,\n20260210,何子墨,abcd23\n'
const SAMPLE = `student_number,display_name,password
20260209,林小雨,
20260210,何子墨,abcd23
20260210,马可欣,
20260301,孙佳怡,
,高天乐,
20260212,唐一一,x
20260213,许诺`

/**
 * Chinese Excel saves CSV as GBK by default; decoding that as UTF-8 garbles every name.
 * Try strict UTF-8 first and fall back to GB18030 (a superset of GBK).
 */
async function readCsvFile(f: File): Promise<string> {
  const buf = await f.arrayBuffer()
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf)
  } catch {
    return new TextDecoder('gb18030').decode(buf)
  }
}

// line numbers here are physical lines, matching the server's rowNumber
const csvLines = (csv: string) => csv.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/)

export function ImportCsvDialog({
  defaultGroupIds = [],
  defaultBookId = '',
  onClose,
  onImported,
}: {
  defaultGroupIds?: string[]
  defaultBookId?: string
  onClose: () => void
  onImported: (batchId: string) => void
}) {
  const idx = useContentIndex().data
  const groups = useGroups().data?.items ?? []
  const [picked, setBookIds] = useState<string[]>(defaultBookId ? [defaultBookId] : [])
  const bookIds = picked.length ? picked : booksOf(idx).slice(0, 1).map((b) => b.id)
  const [groupIds, setGroupIds] = useState<string[]>(defaultGroupIds)
  const opts = () => {
    const ordered = booksOf(idx).filter((b) => bookIds.includes(b.id)).map((b) => b.id)
    return { bookIds: ordered, currentBookId: ordered[0], groupIds }
  }
  const [tab, setTab] = useState<'file' | 'paste'>('file')
  const [csv, setCsv] = useState('')
  const [fileName, setFileName] = useState<string | null>(null)
  const [preview, setPreview] = useState<StudentImportResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const runPreview = async (text: string, keepError = false) => {
    if (!keepError) setError(null)
    if (!text.trim()) return setError('CSV 内容为空')
    if (text.length > 262144) return setError('文件太大（上限 256 KB）')
    setBusy(true)
    try {
      setPreview(await importStudents(text, false, opts()))
    } catch (e) {
      setPreview(null)
      setError(errMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const confirm = async (text: string) => {
    setBusy(true)
    setError(null)
    try {
      const r = await importStudents(text, true, opts())
      if (r.committed && r.credentialBatchId) return onImported(r.credentialBatchId)
      setPreview(r)
    } catch (e) {
      setError(errMessage(e))
      // 422: some rows became invalid since the preview (e.g. a number got taken) — show them again.
      if (e instanceof ApiFailure && e.status === 422) {
        setBusy(false)
        return runPreview(text, true)
      }
    } finally {
      setBusy(false)
    }
  }

  /** Drop invalid rows (by row number) and re-preview with only the valid ones. */
  const dropInvalid = () => {
    if (!preview) return
    const bad = new Set(preview.rows.filter((r) => r.status === 'invalid').map((r) => r.rowNumber))
    const next = csvLines(csv)
      .filter((_, i) => !bad.has(i + 1))
      .join('\n')
    setCsv(next)
    void runPreview(next)
  }

  const onFile = async (f: File | undefined) => {
    if (!f) return
    setFileName(f.name)
    const text = await readCsvFile(f)
    setCsv(text)
    void runPreview(text)
  }

  const downloadTemplate = () => {
    const url = URL.createObjectURL(new Blob(['﻿' + TEMPLATE], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = '学生导入模板.csv'
    a.click()
    URL.revokeObjectURL(url)
  }

  const s = preview?.summary
  const canConfirm = !!preview && s!.invalidRows === 0 && s!.validRows > 0

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title="导入学生（CSV）"
      footer={
        preview ? (
          <>
            <TButton onClick={() => setPreview(null)}>返回修改</TButton>
            {s!.invalidRows > 0 && s!.validRows > 0 && <TButton disabled={busy} onClick={dropInvalid}>去掉 {s!.invalidRows} 行错误，重新预览</TButton>}
            <TButton variant="primary" disabled={!canConfirm || busy} onClick={() => void confirm(csv)}>
              {busy ? '导入中…' : `确认导入 ${s!.validRows} 名学生`}
            </TButton>
          </>
        ) : (
          <>
            <TButton onClick={onClose}>取消</TButton>
            <TButton variant="primary" disabled={!csv.trim() || busy} onClick={() => void runPreview(csv)}>
              {busy ? '检查中…' : '预览'}
            </TButton>
          </>
        )
      }
    >
      {!preview ? (
        <div className="flex flex-col gap-4">
          <Notice>
            列顺序：<code className="font-word">student_number, display_name, password</code>。第一行可以是表头；password 可留空，留空则自动生成 4–6 位易读密码。学号在整个系统里唯一，已经被使用的学号不能导入。
            <button type="button" className="ml-2 font-display font-semibold underline underline-offset-4" onClick={downloadTemplate}>
              下载模板
            </button>
          </Notice>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-semibold">开通的册</span>
              <BookChips idx={idx} value={bookIds} onChange={setBookIds} />
              <span className="text-xs text-ink-soft">导入的学生都开通这些册（开通后一直有效）；第一册是当前册。</span>
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-semibold">加入分组（可选）</span>
              <GroupChips groups={groups} value={groupIds} onChange={setGroupIds} />
            </div>
          </div>
          <div className="flex gap-2" role="tablist">
            {(
              [
                ['file', '上传文件'],
                ['paste', '粘贴内容'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                role="tab"
                aria-selected={tab === k}
                type="button"
                onClick={() => setTab(k)}
                className={`min-h-11 rounded-xl border-2 px-4 font-display ${tab === k ? 'border-ink bg-sun' : 'border-ink/20 bg-white text-ink-soft'}`}
              >
                {label}
              </button>
            ))}
          </div>
          {tab === 'file' ? (
            <div
              className="flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-ink/30 bg-bg px-4 py-10 text-center"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                void onFile(e.dataTransfer.files[0])
              }}
            >
              <p className="text-ink-soft">把 CSV 文件拖到这里，或</p>
              <TButton onClick={() => fileRef.current?.click()}>选择文件…</TButton>
              {fileName && <p className="text-sm">已选择：{fileName}</p>}
              <input ref={fileRef} type="file" accept=".csv,text/csv" hidden onChange={(e) => void onFile(e.target.files?.[0])} />
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <textarea
                aria-label="CSV 内容"
                value={csv}
                onChange={(e) => setCsv(e.target.value)}
                rows={9}
                placeholder={TEMPLATE}
                className="w-full rounded-xl border-2 border-ink/25 bg-white p-3 font-mono text-sm outline-none focus:border-sky"
              />
              <button type="button" className="self-start text-sm text-ink-soft underline underline-offset-4" onClick={() => setCsv(SAMPLE)}>
                填入示例（含几行错误，方便演示）
              </button>
            </div>
          )}
          {error && <p className="text-sm text-[#c2410c]">{error}</p>}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-2 text-sm">
            <span className="rounded-full bg-grass/20 px-3 py-1 font-display">可导入 {s!.validRows} 行</span>
            <span className={`rounded-full px-3 py-1 font-display ${s!.invalidRows ? 'bg-coral/20' : 'bg-ink/5 text-ink-soft'}`}>有问题 {s!.invalidRows} 行</span>
          </div>
          {error && <p className="text-sm text-[#c2410c]">{error}</p>}
          {s!.invalidRows > 0 && <Notice tone="warn">有问题的行需要修改后重新预览；只要还有错误行，就不会导入任何学生。</Notice>}
          <div className="overflow-x-auto rounded-xl border-2 border-ink/10">
            <table className="w-full min-w-[600px] text-sm">
              <thead className="border-b-2 border-ink/10 bg-bg">
                <tr>
                  <th className={thCls}>行</th>
                  <th className={thCls}>学号</th>
                  <th className={thCls}>显示名</th>
                  <th className={thCls}>密码</th>
                  <th className={thCls}>检查结果</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows
                  .filter((r) => r.status !== 'blank')
                  .map((r) => (
                    <tr key={r.rowNumber} className={`border-b border-ink/5 last:border-0 ${r.status === 'invalid' ? 'bg-coral/10' : ''}`}>
                      <td className={`${tdCls} text-ink-soft`}>{r.rowNumber}</td>
                      {r.status === 'skipped_header' ? (
                        <td className={`${tdCls} text-ink-soft`} colSpan={4}>
                          表头，已跳过
                        </td>
                      ) : (
                        <>
                          <td className={`${tdCls} font-word ${r.errors.some((e) => e.field === 'student_number') ? 'text-[#c2410c] font-bold' : ''}`}>{r.studentNumber || '—'}</td>
                          <td className={tdCls}>{r.displayName || '—'}</td>
                          <td className={`${tdCls} text-ink-soft`}>{r.passwordProvided ? '已填写' : '自动生成'}</td>
                          <td className={tdCls}>
                            {r.status === 'valid' ? (
                              <span className="text-[var(--status-graduated)]">✓ 可以导入</span>
                            ) : (
                              <ul className="text-[#c2410c]">
                                {r.errors.map((e, i) => (
                                  <li key={i}>{e.message}</li>
                                ))}
                              </ul>
                            )}
                          </td>
                        </>
                      )}
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Modal>
  )
}
