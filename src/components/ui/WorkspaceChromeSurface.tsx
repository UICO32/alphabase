import type { CSSProperties } from 'react'

interface WorkspaceChromeSurfaceProps {
  titleHeight: number
  top: number
  right: number
  bottom: number
  left: number
}

export function WorkspaceChromeSurface({ top, right, bottom, left, titleHeight }: WorkspaceChromeSurfaceProps) {
  const style = {
    top: -titleHeight,
    '--workspace-chrome-top': `${top + titleHeight}px`,
    '--workspace-chrome-right': `${right}px`,
    '--workspace-chrome-bottom': `${bottom}px`,
    '--workspace-chrome-left': `${left}px`,
  } as CSSProperties

  return (
    <div className="workspace-chrome-surface" style={style} aria-hidden="true">
      <div className="workspace-chrome-strip workspace-chrome-strip-left" data-narrow={left <= top} />
      <div className="workspace-chrome-strip workspace-chrome-strip-right" data-narrow={right <= top} />
      <div className="workspace-chrome-strip workspace-chrome-strip-top" />
      <div className="workspace-chrome-strip workspace-chrome-strip-bottom" />
      <div className="workspace-chrome-corner workspace-chrome-corner-top-left" />
      <div className="workspace-chrome-corner workspace-chrome-corner-top-right" />
      <div className="workspace-chrome-corner workspace-chrome-corner-bottom-left" />
      <div className="workspace-chrome-corner workspace-chrome-corner-bottom-right" />
      <div className="workspace-canvas-aperture" />
    </div>
  )
}
