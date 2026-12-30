import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { SheetGrid } from './SheetGrid'

afterEach(cleanup)
it.each(['hint', 'hand', 'print'] as const)('places the part of speech before the meaning in %s', variant => {
  const { container } = render(<SheetGrid variant={variant} boxes={[{ n: 1, zh: '样本', pos: 'n.' }]} />)
  expect(container.querySelector('.sheet-box-sub')?.textContent).toBe('n.样本')
})
