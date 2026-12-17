import { useEffect, useLayoutEffect } from 'react'
import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'

interface StackCardPresentation {
  dragging: boolean
  hovered: Record<string, string>
  editing: Record<string, string>
}

const stackPresentation = createStore<StackCardPresentation>(() => ({
  dragging: false,
  hovered: {},
  editing: {},
}))

export function setStackCardDragging(dragging: boolean) {
  stackPresentation.setState(state => {
    if (dragging === state.dragging) return state
    return { dragging, hovered: {} }
  })
}

function setStackCard(
  field: 'hovered' | 'editing',
  stackId: string,
  nodeId: string,
) {
  stackPresentation.setState(state => ({
    [field]: { ...state[field], [stackId]: nodeId },
  }))
  return () => {
    stackPresentation.setState(state => {
      if (state[field][stackId] !== nodeId) return state
      const remaining = { ...state[field] }
      delete remaining[stackId]
      return { [field]: remaining }
    })
  }
}

export function useStackCardPresentation(
  stackId: string | undefined,
  nodeId: string,
  hovered: boolean,
  editing: boolean,
  nodeDragging: boolean,
) {
  const dragging = useStore(stackPresentation, state => !!stackId && state.dragging) || nodeDragging
  const activeId = useStore(stackPresentation, state => {
    if (!stackId || state.dragging) return undefined
    return state.hovered[stackId] ?? state.editing[stackId]
  })

  useLayoutEffect(() => {
    if (!stackId || !editing) return
    return setStackCard('editing', stackId, nodeId)
  }, [stackId, nodeId, editing])

  useEffect(() => {
    if (!stackId || !hovered || dragging) return
    let clearHover: (() => void) | undefined
    const timer = window.setTimeout(() => {
      if (!stackPresentation.getState().dragging) {
        clearHover = setStackCard('hovered', stackId, nodeId)
      }
    }, 120)
    return () => {
      window.clearTimeout(timer)
      clearHover?.()
    }
  }, [stackId, nodeId, hovered, dragging])

  return {
    active: !!stackId && !dragging && activeId === nodeId,
    muted: !dragging && !!activeId && activeId !== nodeId,
  }
}
