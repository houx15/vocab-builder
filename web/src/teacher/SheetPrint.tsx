import { Icon } from '../components/Icon'

// Each unit is handed in separately, in papers of at most 50 words.
export function SheetPrint({ count }: { count: number }) {
  return Array.from({ length: Math.ceil(count / 50) }, (_, i) => {
    const size = Math.min(count - i * 50, 50)
    return (
      <a key={i} className="y-btn y-btn-secondary y-btn-sm inline-flex items-center gap-1"
        target="_blank" rel="noopener" href={`/dictation/sheet?n=${size}&teacher=1`}>
        <Icon name="printer" size={16} />
        打印听写纸{count > 50 ? ` · 第 ${i + 1} 份（${size} 词）` : ''}
      </a>
    )
  })
}
