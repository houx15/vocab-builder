import { motion } from 'motion/react'
import { useEffect, useState } from 'react'
import { sfx } from '../lib/audio'

const SYMBOLS = ['1234567890', '-.,/()!?…', 'éèü']
const ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm']

/**
 * In-app letter keyboard (spec 4.6 / 9.6): big keys, no autocorrect, never opens the
 * system keyboard. Physical keyboards also work.
 */
export function LetterKeyboard({
  onKey,
  onBackspace,
  onEnter,
  enterLabel = '写好了 ✓',
  enterDisabled = false,
  disabled,
  allowShift = true,
  allowSymbols = false,
  allowSpace = false,
  allowApostrophe = false,
}: {
  onKey: (ch: string) => void
  onBackspace: () => void
  onEnter: () => void
  enterLabel?: string
  enterDisabled?: boolean
  disabled?: boolean
  allowShift?: boolean
  allowSymbols?: boolean
  allowSpace?: boolean
  allowApostrophe?: boolean
}) {
  const [symbols, setSymbols] = useState(false)
  const [shift, setShift] = useState(false)

  useEffect(() => {
    if (disabled) return
    const h = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (/^[a-zA-Z]$/.test(e.key)) {
        onKey(e.key)
        sfx('tap')
      } else if (allowSymbols && e.key.length === 1 && SYMBOLS.some(row => row.includes(e.key.toLowerCase()))) onKey(e.key)
      else if (e.key === "'" || e.key === "’") onKey("'")
      else if (e.key === ' ' && allowSpace) onKey(' ')
      else if (e.key === 'Backspace') onBackspace()
      else if (e.key === 'Enter' && !enterDisabled) onEnter()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onKey, onBackspace, onEnter, enterDisabled, disabled, allowSpace, allowSymbols])

  const press = (ch: string) => {
    if (disabled) return
    sfx('tap')
    onKey(shift ? ch.toUpperCase() : ch)
    if (shift) setShift(false)
  }

  const key = 'btn letter-key bg-white text-ink font-word text-3xl h-[60px] min-w-[56px] flex-1 max-w-[76px] flex items-center justify-center !px-0'
  return (
    <div role="group" aria-label="拼写键盘" className={`letter-keyboard w-full max-w-[860px] mx-auto flex flex-col gap-2 select-none ${disabled ? 'opacity-50 pointer-events-none' : ''}`}>
      {(symbols && allowSymbols ? SYMBOLS : ROWS).map((row, r) => (
        <div key={r} className="keyboard-row flex justify-center gap-2">
          {r === 2 && allowShift && (
            <motion.button whileTap={{ scale: 0.9 }} type="button" className={`${key} !max-w-[96px] ${shift ? '!bg-sun' : ''} text-xl font-display`} onClick={() => setShift((s) => !s)} aria-label="大写">
              ⇧
            </motion.button>
          )}
          {[...row].map((ch) => (
            <motion.button key={ch} whileTap={{ scale: 0.88, y: 3 }} type="button" className={key} onClick={() => press(ch)}>
              {shift ? ch.toUpperCase() : ch}
            </motion.button>
          ))}
          {r === 2 && (
            <motion.button whileTap={{ scale: 0.9 }} type="button" className={`${key} !max-w-[96px] text-2xl`} onClick={() => !disabled && onBackspace()} aria-label="删除">
              ⌫
            </motion.button>
          )}
        </div>
      ))}
      <div className="keyboard-row flex flex-wrap justify-center gap-2">
        {allowSymbols && (
          <button type="button" className="btn bg-white h-[60px] px-3" aria-pressed={symbols}
            aria-label={symbols ? '切换到字母' : '切换到数字和符号'}
            onClick={() => { setSymbols(!symbols); setShift(false) }}>{symbols ? 'ABC' : '123'}</button>
        )}
        {allowApostrophe && (
          <button type="button" className={key} onClick={() => press("'")} aria-label="撇号">’</button>
        )}
        {allowSpace && (
          <button type="button" className="btn bg-white h-[60px] px-4 sm:px-6" onClick={() => press(' ')}>空格</button>
        )}
        <motion.button whileTap={{ scale: 0.95 }} type="button" disabled={disabled || enterDisabled} className="btn bg-grass text-white text-xl sm:text-2xl h-[60px] px-6 sm:px-16" onClick={() => !disabled && onEnter()}>
          {enterLabel}
        </motion.button>
      </div>
    </div>
  )
}
