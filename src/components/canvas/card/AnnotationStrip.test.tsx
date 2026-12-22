// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { ReactFlowProvider } from '@xyflow/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup } from '@testing-library/react'
import { AnnotationContext } from './annotationContext'
import { AnnotationStrip } from './AnnotationStrip'

afterEach(cleanup)

function renderStrip(text = '旧批注') {
  const snapshotNow = vi.fn()
  const setNodes = vi.fn()
  render(
    <ReactFlowProvider>
      <AnnotationContext.Provider value={{ snapshotNow, setNodes }}>
        <AnnotationStrip
          nodeId="node-1"
          text={text}
          color="white"
          darkMode={false}
          editing={false}
        />
      </AnnotationContext.Provider>
    </ReactFlowProvider>,
  )
  return { snapshotNow, setNodes }
}

describe('AnnotationStrip edit lifecycle', () => {
  it('commits the latest draft when pointerdown lands outside the input', () => {
    const { snapshotNow, setNodes } = renderStrip()
    fireEvent.doubleClick(screen.getByRole('button', { name: '旧批注' }))
    const input = screen.getByLabelText('编辑批注')
    fireEvent.change(input, { target: { value: '新批注' } })

    fireEvent.pointerDown(input)
    expect(setNodes).not.toHaveBeenCalled()

    fireEvent.pointerDown(document.body)
    expect(snapshotNow).toHaveBeenCalledOnce()
    expect(setNodes).toHaveBeenCalledOnce()
    const update = setNodes.mock.calls[0][0] as (nodes: Array<{ id: string; data: Record<string, unknown> }>) => Array<{ id: string; data: Record<string, unknown> }>
    expect(update([{ id: 'node-1', data: { annotationText: '旧批注' } }])[0].data.annotationText).toBe('新批注')
  })

  it('discards the draft on Escape', () => {
    const { setNodes } = renderStrip()
    fireEvent.doubleClick(screen.getByRole('button', { name: '旧批注' }))
    const input = screen.getByLabelText('编辑批注')
    fireEvent.change(input, { target: { value: '不该保存' } })
    fireEvent.keyDown(input, { key: 'Escape' })
    fireEvent.blur(input)

    expect(setNodes).not.toHaveBeenCalled()
  })
})
