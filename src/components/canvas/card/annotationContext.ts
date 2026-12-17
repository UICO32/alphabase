import { createContext, type Dispatch, type SetStateAction } from 'react'
import type { Node } from '@xyflow/react'

export const AnnotationContext = createContext<{
  snapshotNow: () => void
  setNodes: Dispatch<SetStateAction<Node[]>>
} | null>(null)
