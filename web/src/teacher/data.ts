/**
 * Data hooks for teacher pages. Phase A reads the zustand mock; Phase B replaces the bodies with
 * openapi-fetch calls (same return shapes — see ./types.ts) and keeps the pages untouched.
 */
import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { loadIndex, loadPack, type Pack } from '../lib/content'
import {
  getAssignmentList,
  getClassDashboard,
  getClassDetail,
  getClassList,
  getCredentialSheet,
  getStudentProgress,
  getStudentRecordings,
  latestBatch,
  useTeacherMock,
} from '../mock/teacher'
import type { ContentIndex } from '../gen/content.zod'

/** Absolute path where TeacherApp is mounted (e.g. "/teacher"), so pages can build links. */
export const TeacherBaseContext = createContext('/teacher')
export const useTeacherBase = () => useContext(TeacherBaseContext)

function useSlice() {
  return useTeacherMock(useShallow((s) => ({ classes: s.classes, students: s.students, assignments: s.assignments, batches: s.batches })))
}

export function useClassList() {
  const s = useSlice()
  return useMemo(() => getClassList(s), [s])
}

export function useClassDetail(classId: string | undefined) {
  const s = useSlice()
  return useMemo(() => (classId ? getClassDetail(s, classId) : null), [s, classId])
}

export function useAssignments(classId: string) {
  const s = useSlice()
  return useMemo(() => getAssignmentList(s, classId), [s, classId])
}

export function useDashboard(classId: string, unitId: string | null, pack: Pack | null) {
  const s = useSlice()
  return useMemo(() => getClassDashboard(s, classId, unitId, pack && pack.unit.id === unitId ? pack : null), [s, classId, unitId, pack])
}

export function useCredentialSheet(classId: string, batchId: string | undefined) {
  const s = useSlice()
  return useMemo(() => getCredentialSheet(s, classId, batchId), [s, classId, batchId])
}

export function useLatestBatch(classId: string) {
  const s = useSlice()
  return useMemo(() => latestBatch(s, classId), [s, classId])
}

export function useStudentProgress(studentId: string | undefined, packs: readonly Pack[]) {
  const s = useSlice()
  return useMemo(() => (studentId ? getStudentProgress(s, studentId, packs) : null), [s, studentId, packs])
}

export function useRecordings(studentId: string | undefined, pack: Pack | null) {
  return useMemo(() => (studentId && pack ? getStudentRecordings(studentId, pack) : { items: [] }), [studentId, pack])
}

type Async<T> = { data: T | null; error: string | null }

export function useContentIndex(): Async<ContentIndex> {
  const [st, setSt] = useState<Async<ContentIndex>>({ data: null, error: null })
  useEffect(() => {
    let alive = true
    loadIndex().then(
      (data) => alive && setSt({ data, error: null }),
      (e: unknown) => alive && setSt({ data: null, error: e instanceof Error ? e.message : String(e) }),
    )
    return () => {
      alive = false
    }
  }, [])
  return st
}

export function usePack(unitId: string | null): Async<Pack> {
  const [st, setSt] = useState<Async<Pack> & { id: string | null }>({ data: null, error: null, id: null })
  useEffect(() => {
    if (!unitId) return
    let alive = true
    loadPack(unitId).then(
      (data) => alive && setSt({ data, error: null, id: unitId }),
      (e: unknown) => alive && setSt({ data: null, error: e instanceof Error ? e.message : String(e), id: unitId }),
    )
    return () => {
      alive = false
    }
  }, [unitId])
  if (!unitId || st.id !== unitId) return { data: null, error: null }
  return { data: st.data, error: st.error }
}

/** Packs of every unit in the index (student detail shows all units the student touched). */
export function useAllPacks(): Async<Pack[]> {
  const [st, setSt] = useState<Async<Pack[]>>({ data: null, error: null })
  useEffect(() => {
    let alive = true
    loadIndex()
      .then((idx) => Promise.all(idx.units.map((u) => loadPack(u.unit.id))))
      .then(
        (data) => alive && setSt({ data, error: null }),
        (e: unknown) => alive && setSt({ data: null, error: e instanceof Error ? e.message : String(e) }),
      )
    return () => {
      alive = false
    }
  }, [])
  return st
}
