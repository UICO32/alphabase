import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const source = readFileSync(resolve(here, 'CardEditorEntry.tsx'), 'utf8')

describe('CardEditorEntry wiring', () => {
  it('keeps the real preview visible until the panel editor is ready, and mounts canvas editing immediately', () => {
    expect(source).toContain('<CardBlockNoteEditor')
    expect(source).toContain("inline ? 'interactive'")
    expect(source).toContain('data-editor-entry-phase={effectivePhase}')
    expect(source).toContain('card-preview-native')
    expect(source).toContain('onReady={inline ? undefined : handleReady}')
  })

  it('uses an animation frame for an atomic preview-to-editor swap', () => {
    const readyHandler = source.split('const handleReady = ')[1]?.split('\n  return (')[0] ?? ''
    expect(readyHandler).toContain('requestAnimationFrame')
    expect(readyHandler).toContain("dispatch({ type: 'interactive', entryKey: readyKey })")
    expect(readyHandler).not.toContain('setTimeout')
    expect(source).not.toContain('onTransitionEnd')
  })
})
