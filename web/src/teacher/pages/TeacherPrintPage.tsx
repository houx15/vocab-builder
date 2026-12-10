import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { WordListPrintPage } from '../../components/WordListPrint'
import { useContentIndex, useTeacherBase } from '../data'
import { LoadError, Spinner } from '../ui'

/** 打印词表 for teachers (decisions.md #75): any book of the textbook. ?book=&units=a,b */
export function TeacherPrintPage() {
  const [params] = useSearchParams()
  const nav = useNavigate()
  const base = useTeacherBase()
  const q = useContentIndex()
  if (!q.data) return q.error ? <LoadError message={q.error} /> : <Spinner />
  const units = (params.get('units') ?? '').split(',').filter(Boolean)
  return (
    <WordListPrintPage
      index={q.data}
      initialBookId={params.get('book')}
      initialUnitIds={units}
      backLink={
        <Link
          to={`${base}/content`}
          onClick={(e) => {
            if (window.history.length > 1) {
              e.preventDefault()
              nav(-1)
            }
          }}
          className="font-display text-ink-soft hover:text-ink"
        >
          ← 返回
        </Link>
      }
    />
  )
}
