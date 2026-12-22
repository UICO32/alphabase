import { createElement, type ComponentProps } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ReactFlowProvider } from '@xyflow/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CardActionBar } from './CardActionBar'

function actionBar(props: Partial<ComponentProps<typeof CardActionBar>> = {}) {
  return createElement(ReactFlowProvider, {
    children: createElement(CardActionBar, {
      cardId: 'toolbar-card',
      color: 'white',
      collapsed: false,
      collapsedTitle: '',
      isHovered: false,
      selected: false,
      isConnecting: false,
      onToggleCollapse: vi.fn(),
      onRemoveFromBoard: vi.fn(),
      onMoveToBoard: vi.fn(),
      onColorChange: vi.fn(),
      ...props,
    }),
  })
}

afterEach(cleanup)

describe('CardActionBar collapsed title contract', () => {
  it('renders the collapsed title beside an always-visible expand control', () => {
    const onToggleCollapse = vi.fn()
    render(actionBar({ collapsed: true, thoughtView: 'folded', collapsedTitle: '剪藏标题', onToggleCollapse }))

    expect(screen.getByTestId('collapsed-card-title').textContent).toBe('剪藏标题')
    fireEvent.click(screen.getByTitle('展开卡片'))
    expect(onToggleCollapse).toHaveBeenCalledOnce()
  })

  it('does not mount hidden action controls for idle expanded cards', () => {
    const { rerender } = render(actionBar())
    expect(screen.queryAllByRole('button')).toHaveLength(0)

    rerender(actionBar({ isHovered: true }))
    expect(screen.getByTitle('AI 摘要')).toBeTruthy()
    expect(screen.getByTitle('更多操作')).toBeTruthy()
  })
})
