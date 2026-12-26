import type { InputHTMLAttributes } from 'react'
import { Icon } from '../components/Icon'

function chineseDate(value: string) {
  const [y, m, d] = value.split('-').map(Number)
  if (!y || !m || !d) return ''
  const weekday = '日一二三四五六'[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]
  return `${y}年${m}月${d}日（周${weekday}）`
}

// Keep native keyboard and calendar controls, independent of the browser's display locale.
export function DateField({ className, value, ...props }: InputHTMLAttributes<HTMLInputElement> & { value: string }) {
  const label = props['aria-label'] ?? '截止日期'
  return (
    <span className={`relative inline-flex max-w-full items-center justify-between gap-1 focus-within:ring-2 focus-within:ring-[var(--brand)] ${className}`}>
      <span aria-hidden className="whitespace-nowrap">{chineseDate(value) || (label.includes('开始') ? '开始日期' : label.includes('结束') ? '结束日期' : '选择日期')}</span>
      <Icon name="calendar" size={15} />
      <input {...props} type="date" aria-label={label} value={value}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        onClick={e => {
          try { e.currentTarget.showPicker?.() } catch { /* native control handles unsupported contexts */ }
        }} />
    </span>
  )
}
