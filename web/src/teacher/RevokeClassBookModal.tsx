import { useEffect, useState } from 'react'
import { ActionButton, ErrorState, LoadingState } from '../components/DesignPrimitives'
import { ApiFailure } from '../lib/api'
import { changeBookAccess, errMessage } from './data'
import type { RevocationEffect } from './types'
import { Modal } from './ui'

const BLOCKED_REASON: Record<string, string> = {
  last_book: '仅剩最后一册',
  grant_locked: '已有学习或作业记录',
}

type RevokeTarget =
  | { groupId: string; groupName: string; studentIds?: undefined; scopeLabel?: undefined }
  | { studentIds: string[]; scopeLabel: string; groupId?: undefined; groupName?: undefined }

/**
 * Unified book revocation preview & confirmation modal for ALL revocation paths:
 * class-level (`groupId`), bulk selection (`studentIds`), or single student (`studentIds: [id]`).
 * Every removal goes through the server's source-aware preview + confirm flow.
 */
export function RevokeClassBookModal(
  props: RevokeTarget & {
    bookId: string
    bookName: string
    groupNames?: Map<string, string>
    onClose: () => void
    onDone: (msg: string) => void
  },
) {
  const { bookId, bookName, groupNames, onClose, onDone } = props
  const groupId = props.groupId
  const studentIds = props.studentIds
  const scopeTitle = props.groupName ? `「${props.groupName}」` : props.scopeLabel ?? '所选学生'
  const studentKey = studentIds ? studentIds.join(',') : ''

  const [includeShared, setIncludeShared] = useState(false)
  const [effects, setEffects] = useState<RevocationEffect[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reloadTick, setReloadTick] = useState(0)

  useEffect(() => {
    let live = true
    const reqBody = groupId
      ? { action: 'revoke' as const, groupId, bookIds: [bookId], preview: true, includeShared }
      : { action: 'revoke' as const, studentIds: studentIds ?? [], bookIds: [bookId], preview: true, includeShared }

    changeBookAccess(reqBody).then(
      (res) => {
        if (!live) return
        setEffects(res.effects ?? [])
        setError(null)
        setLoading(false)
      },
      (e: unknown) => {
        if (!live) return
        setError(errMessage(e))
        setLoading(false)
      },
    )
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId, studentKey, bookId, includeShared, reloadTick])

  const loses = (effects ?? []).filter((e) => e.losesAccess && !e.blocked)
  const keeps = (effects ?? []).filter((e) => !e.losesAccess && !e.blocked)
  const blocked = (effects ?? []).filter((e) => !!e.blocked)
  const hasOtherSources = (effects ?? []).some((e) => e.direct || e.otherGroupIds.length > 0)
  const canConfirm = !loading && !busy && effects !== null && blocked.length === 0

  const onConfirm = async () => {
    if (!canConfirm || !effects) return
    setBusy(true)
    setError(null)
    try {
      const reqBody = groupId
        ? { action: 'revoke' as const, groupId, bookIds: [bookId], preview: false, includeShared, confirm: effects }
        : {
            action: 'revoke' as const,
            studentIds: studentIds ?? [],
            bookIds: [bookId],
            preview: false,
            includeShared,
            confirm: effects,
          }
      await changeBookAccess(reqBody)
      onDone(
        loses.length > 0
          ? `已为${scopeTitle}收回《${bookName}》（${loses.length} 人不再持有此册）`
          : `已移除${scopeTitle}对应的《${bookName}》授权来源`,
      )
    } catch (e) {
      setError(errMessage(e))
      if (e instanceof ApiFailure && (e.status === 409 || e.body?.code === 'preview_changed')) {
        setLoading(true)
        setReloadTick((n) => n + 1)
      }
    } finally {
      setBusy(false)
    }
  }

  const formatKeepReason = (e: RevocationEffect): string => {
    const parts: string[] = []
    if (e.direct && groupId) parts.push('单独授权')
    if (e.otherGroupIds.length > 0) {
      const names = e.otherGroupIds.map((gid) => groupNames?.get(gid)).filter(Boolean)
      parts.push(names.length > 0 ? names.join(' / ') : '其他班')
    }
    return parts.join(' + ') || '其他来源'
  }

  return (
    <Modal
      open
      wide
      onClose={() => {
        if (!busy) onClose()
      }}
      title={`收回${scopeTitle}的《${bookName}》`}
      footer={
        <>
          <ActionButton variant="secondary" disabled={busy} onClick={onClose}>
            取消
          </ActionButton>
          <ActionButton variant="danger" disabled={!canConfirm} onClick={() => void onConfirm()}>
            {busy ? '正在收回…' : blocked.length > 0 ? '存在受保护学生，无法收回' : '确认收回'}
          </ActionButton>
        </>
      }
    >
      {error && (
        <div className="mb-3">
          <ErrorState
            message={error}
            onRetry={() => {
              setLoading(true)
              setReloadTick((n) => n + 1)
            }}
          />
        </div>
      )}

      {loading ? (
        <LoadingState rows={2} label="正在核对每位学生的授权来源…" />
      ) : effects && effects.length === 0 ? (
        <p className="py-4 text-sm text-[var(--ink-soft)]">目前没有持有《{bookName}》的学生。</p>
      ) : effects ? (
        <div className="flex flex-col gap-3.5 text-sm">
          {blocked.length > 0 && (
            <div className="rounded-xl border border-[#e6bfb2] bg-[var(--terra-soft)] p-3">
              <div className="font-bold text-[var(--terra-ink)]">以下 {blocked.length} 人受保护，整批无法执行</div>
              <ul className="mt-1.5 flex flex-wrap gap-1.5 text-xs text-[var(--terra-ink)]">
                {blocked.map((e) => (
                  <li key={e.studentId} className="rounded-lg bg-white/80 px-2 py-1 font-semibold">
                    {e.displayName}（{BLOCKED_REASON[e.blocked] ?? e.blocked}）
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="rounded-xl border border-[var(--line)] bg-[#faf7ef] p-3">
            <div className="font-bold text-ink">
              将失去《{bookName}》授权（{loses.length} 人）
            </div>
            {loses.length === 0 ? (
              <p className="mt-1 text-xs text-[var(--ink-soft)]">没有人会失去此册（其他班级或单独授权仍保留）。</p>
            ) : (
              <div className="mt-1.5 flex flex-wrap gap-1.5 text-xs">
                {loses.map((e) => (
                  <span key={e.studentId} className="rounded-lg bg-[var(--terra-soft)] px-2 py-0.5 font-semibold text-[var(--terra-ink)]">
                    {e.displayName}
                  </span>
                ))}
              </div>
            )}
          </div>

          {keeps.length > 0 && (
            <div className="rounded-xl border border-[#d6e2cd] bg-[var(--meadow)]/65 p-3">
              <div className="font-bold text-[var(--brand)]">
                仍保留《{bookName}》（{keeps.length} 人，另有其他班或单独授权）
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1.5 text-xs text-ink">
                {keeps.map((e) => (
                  <span key={e.studentId} className="rounded-lg bg-white/85 px-2 py-0.5 font-medium">
                    {e.displayName}
                    <span className="ml-1 text-[11px] text-[var(--ink-muted)]">{formatKeepReason(e)}</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {(keeps.length > 0 || includeShared || (!groupId && hasOtherSources)) && (
            <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-[var(--line)] bg-card px-3 py-2.5 text-xs text-ink">
              <input
                type="checkbox"
                checked={includeShared}
                disabled={busy}
                onChange={(e) => {
                  setLoading(true)
                  setIncludeShared(e.target.checked)
                }}
                className="mt-0.5 h-4 w-4 accent-[var(--brand)]"
              />
              <span>
                同时收回这些学生来自其他班级或单独授予的《{bookName}》
              </span>
            </label>
          )}
        </div>
      ) : null}
    </Modal>
  )
}
