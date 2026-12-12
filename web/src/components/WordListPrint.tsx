import { useEffect, useMemo, useState } from 'react'
import type { ContentIndex } from '../gen/content.zod'
import { assetUrl, exampleOf, loadPack, type Pack, type Word } from '../lib/content'
import { BLOCK_COLOR } from './Block'

/**
 * Printable word list (打印词表, decisions.md #75): a book or some of its units, in one of three
 * versions, printed by the browser (A4; "Save as PDF" covers PDF). Used by the teacher (any
 * book) and the student (granted books only: the student's catalog only lists those).
 */

export type PrintVersion = 'full' | 'en_blank' | 'zh_blank'

export const PRINT_VERSIONS: Array<{ id: PrintVersion; label: string; hint: string }> = [
  { id: 'full', label: '完整版', hint: '单词、音标、词性、中文' },
  { id: 'en_blank', label: '默写版（看中文写英文）', hint: '词性、中文，英文留空' },
  { id: 'zh_blank', label: '看英文写中文', hint: '单词，中文留空' },
]

export interface PrintOptions {
  ipa: boolean
  color: boolean
  pictures: boolean
  examples: boolean
}

const PRINT_CSS = `
@media print {
  @page { size: A4; margin: 12mm; }
  html, body { background: #fff !important; }
  .vb-print-unit { break-inside: auto; }
  .vb-print-unit h2 { break-after: avoid; }
  .vb-print-row { break-inside: avoid; }
  .vb-print-sheet { box-shadow: none !important; border: none !important; padding: 0 !important; }
}
`

interface Book {
  id: string
  name: string
  units: Array<{ id: string; title: string }>
}

export function booksFromIndex(idx: ContentIndex | null | undefined): Book[] {
  const out: Book[] = []
  for (const u of idx?.units ?? []) {
    let b = out.find((x) => x.id === u.book.id)
    if (!b) out.push((b = { id: u.book.id, name: u.book.name, units: [] }))
    b.units.push({ id: u.unit.id, title: u.unit.title })
  }
  return out
}

function todayLabel() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function ColoredWord({ word, color }: { word: Word; color: boolean }) {
  if (!color || word.phonics.length === 0) return <span>{word.text}</span>
  // phonics blocks cover the letters; spaces / apostrophes in the text are kept by walking it
  const out: React.ReactNode[] = []
  let i = 0
  word.phonics.forEach((b, k) => {
    const at = word.text.toLowerCase().indexOf(b.grapheme.toLowerCase(), i)
    if (at > i) out.push(<span key={`g${k}`}>{word.text.slice(i, at)}</span>)
    const start = at >= 0 ? at : i
    const silent = b.type === 'magic_e' || b.type === 'silent'
    out.push(
      <span key={k} style={{ color: silent ? 'var(--ink-soft)' : BLOCK_COLOR[b.type] }}>
        {word.text.slice(start, start + b.grapheme.length)}
      </span>,
    )
    i = start + b.grapheme.length
  })
  if (i < word.text.length) out.push(<span key="rest">{word.text.slice(i)}</span>)
  return <>{out}</>
}

/** The printable sheet itself (also the on-screen preview). */
export function WordListSheet({
  bookName,
  units,
  version,
  options,
  subtitle,
}: {
  bookName: string
  units: Array<{ id: string; title: string; pack: Pack }>
  version: PrintVersion
  options: PrintOptions
  subtitle?: string
}) {
  let n = 0
  const blank = <span className="inline-block w-full border-b-2 border-ink/40">&nbsp;</span>
  return (
    <div className="vb-print-sheet rounded-2xl border-2 border-ink/10 bg-white p-6 text-ink" data-testid="word-list-sheet">
      <header className="mb-4 flex flex-wrap items-baseline justify-between gap-2 border-b-2 border-ink/20 pb-2">
        <h1 className="font-display text-xl font-semibold">
          {bookName} · 单词表{version === 'en_blank' ? '（默写）' : version === 'zh_blank' ? '（写中文）' : ''}
        </h1>
        <span className="text-sm text-ink-soft">
          {subtitle ? subtitle + ' · ' : ''}
          {todayLabel()}
        </span>
      </header>
      {units.map((u) => (
        <section key={u.id} className="vb-print-unit mb-5" data-unit={u.id}>
          <h2 className="mb-1 font-display text-base font-semibold">{u.title}</h2>
          <table className="w-full border-collapse text-[15px]">
            <tbody>
              {u.pack.words.map((w) => {
                n++
                const ex = exampleOf(u.pack, w)?.text
                return (
                  <tr key={w.id} className="vb-print-row border-b border-ink/10 align-top" data-word={w.text}>
                    <td className="w-8 py-1.5 pr-2 text-right tabular-nums text-ink-soft">{n}</td>
                    {options.pictures && (
                      <td className="w-14 py-1">{w.image ? <img src={assetUrl(w.image)} alt="" className="h-12 w-12 object-contain" /> : null}</td>
                    )}
                    {version !== 'en_blank' && (
                      <td className="w-[30%] py-1.5 pr-3 font-word text-lg font-semibold">
                        <ColoredWord word={w} color={options.color} />
                      </td>
                    )}
                    {version === 'full' && options.ipa && <td className="w-[18%] py-1.5 pr-3 text-ink-soft">{w.ipa}</td>}
                    {version !== 'zh_blank' && <td className="w-12 py-1.5 pr-2 text-ink-soft">{w.pos}</td>}
                    {version === 'zh_blank' ? (
                      <td className="py-1.5">{blank}</td>
                    ) : (
                      <td className="py-1.5 pr-3">
                        {w.zh}
                        {version === 'full' && options.examples && ex && <div className="text-sm italic text-ink-soft">{ex}</div>}
                      </td>
                    )}
                    {version === 'en_blank' && <td className="w-[38%] py-1.5">{blank}</td>}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </section>
      ))}
    </div>
  )
}

/**
 * The print page: book + units + version + options, a preview identical to the print, and a
 * print button. `index` lists the books the viewer may print.
 */
export function WordListPrintPage({
  index,
  initialBookId,
  initialUnitIds,
  backLink,
  title = '打印词表',
}: {
  index: ContentIndex
  initialBookId?: string | null
  initialUnitIds?: string[]
  backLink: React.ReactNode
  title?: string
}) {
  const books = useMemo(() => booksFromIndex(index), [index])
  const [bookId, setBookId] = useState(() => (initialBookId && books.some((b) => b.id === initialBookId) ? initialBookId : books[0]?.id ?? ''))
  const book = books.find((b) => b.id === bookId)
  const [unitIds, setUnitIds] = useState<string[]>(() => {
    const b = books.find((x) => x.id === bookId)
    const valid = (initialUnitIds ?? []).filter((id) => b?.units.some((u) => u.id === id))
    return valid.length ? valid : (b?.units.map((u) => u.id) ?? [])
  })
  const [version, setVersion] = useState<PrintVersion>('full')
  const [options, setOptions] = useState<PrintOptions>({ ipa: true, color: true, pictures: false, examples: false })
  const [packs, setPacks] = useState<Record<string, Pack>>({})
  const [failedSelection, setFailedSelection] = useState<string[] | null>(null)

  const chooseBook = (id: string) => {
    setBookId(id)
    setUnitIds(books.find((b) => b.id === id)?.units.map((u) => u.id) ?? [])
  }

  useEffect(() => {
    let live = true
    const missing = unitIds.filter((id) => !packs[id])
    if (missing.length === 0) return
    Promise.all(missing.map((id) => loadPack(id).then((p) => [id, p] as const))).then(
      (rows) => live && setPacks((cur) => ({ ...cur, ...Object.fromEntries(rows) })),
      () => live && setFailedSelection(unitIds),
    )
    return () => {
      live = false
    }
  }, [unitIds, packs])

  const selected = (book?.units ?? []).filter((u) => unitIds.includes(u.id))
  const ready = selected.every((u) => packs[u.id])
  const toggleUnit = (id: string) => setUnitIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]))
  const wordTotal = selected.reduce((n, u) => n + (packs[u.id]?.words.length ?? 0), 0)

  return (
    <div className="min-h-screen bg-[var(--paper,#fffaf0)]">
      <style>{PRINT_CSS}</style>
      <div className="mx-auto max-w-4xl px-4 py-5 print:max-w-none print:p-0">
        <div className="mb-4 space-y-4 rounded-2xl border-2 border-ink/10 bg-card p-5 print:hidden">
          <div className="flex flex-wrap items-center gap-3">
            {backLink}
            <h1 className="min-w-0 flex-1 font-display text-2xl font-semibold">{title}</h1>
            <button type="button" className="btn bg-sun px-5 font-display" disabled={!ready || selected.length === 0} onClick={() => window.print()}>
              打印
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 font-display">
              册
              <select className="rounded-xl border-2 border-ink/15 bg-white px-3 py-2" value={bookId} onChange={(e) => chooseBook(e.target.value)} aria-label="选择册">
                {books.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
            <span className="text-sm text-ink-soft">
              {selected.length} 个单元 · {wordTotal} 个词
            </span>
          </div>
          <fieldset>
            <legend className="mb-1 font-display">单元</legend>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="rounded-full border-2 border-ink/15 px-3 py-1 text-sm" onClick={() => setUnitIds(book?.units.map((u) => u.id) ?? [])}>
                全选
              </button>
              {book?.units.map((u) => (
                <label key={u.id} className="flex cursor-pointer items-center gap-1.5 rounded-full border-2 border-ink/15 px-3 py-1 text-sm">
                  <input type="checkbox" checked={unitIds.includes(u.id)} onChange={() => toggleUnit(u.id)} />
                  {u.title}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-1 font-display">版本</legend>
            <div className="flex flex-wrap gap-2">
              {PRINT_VERSIONS.map((v) => (
                <label key={v.id} className={`flex cursor-pointer items-center gap-1.5 rounded-full border-2 px-3 py-1 text-sm ${version === v.id ? 'border-ink bg-sun/30' : 'border-ink/15'}`} title={v.hint}>
                  <input type="radio" name="print-version" checked={version === v.id} onChange={() => setVersion(v.id)} />
                  {v.label}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-1 font-display">选项</legend>
            <div className="flex flex-wrap gap-3 text-sm">
              {(
                [
                  ['ipa', '音标'],
                  ['color', '彩色拼读块'],
                  ['pictures', '图片'],
                  ['examples', '例句'],
                ] as const
              ).map(([k, label]) => {
                // 音标 / 例句 only appear in the 完整版; colours only where the English is shown
                const off = (k === 'ipa' || k === 'examples') ? version !== 'full' : k === 'color' ? version === 'en_blank' : false
                return (
                  <label key={k} className={`flex items-center gap-1.5 ${off ? 'opacity-40' : ''}`}>
                    <input type="checkbox" disabled={off} checked={options[k] && !off} onChange={(e) => setOptions((o) => ({ ...o, [k]: e.target.checked }))} />
                    {label}
                  </label>
                )
              })}
            </div>
          </fieldset>
        </div>
        {failedSelection === unitIds ? (
          <p role="alert" className="mb-3 text-[#c2410c] print:hidden">
            词表加载失败，请检查网络后重试。 <button type="button" className="btn bg-white" onClick={() => setUnitIds([...unitIds])}>重试</button>
          </p>
        ) : selected.length === 0 ? (
          <p className="text-center text-ink-soft print:hidden">请至少选一个单元。</p>
        ) : !ready ? (
          <p className="text-center text-ink-soft print:hidden">加载中…</p>
        ) : (
          <WordListSheet bookName={book?.name ?? ''} units={selected.map((u) => ({ ...u, pack: packs[u.id] }))} version={version} options={options} />
        )}
      </div>
    </div>
  )
}
