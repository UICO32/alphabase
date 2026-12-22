// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react'
import { ReactFlowProvider, useStoreApi } from '@xyflow/react'
import type { PropsWithChildren } from 'react'
import { describe, expect, it } from 'vitest'
import { EdgeReconnectSnap } from './CustomConnectionLine'

function Canvas({ children }: PropsWithChildren) {
  return (
    <ReactFlowProvider>
      <EdgeReconnectSnap />
      {children}
    </ReactFlowProvider>
  )
}

describe('EdgeReconnectSnap', () => {
  it('keeps a nearby anchor within React Flow’s reconnect radius across zoom levels', () => {
    const { result } = renderHook(useStoreApi, { wrapper: Canvas })

    for (const zoom of [0.25, 1, 2]) {
      act(() => result.current.setState({ transform: [0, 0, zoom] }))
      const { connectionRadius } = result.current.getState()
      expect(connectionRadius * zoom).toBe(24)
    }
  })
})
