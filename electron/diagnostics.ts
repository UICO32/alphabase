import { app, dialog, ipcMain, powerMonitor, type BrowserWindow } from 'electron'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const WINDOW_MS = 300_000
const MAX_EVENTS = 360
// A replacement window can open before the previous window finishes its last write.
let pending = Promise.resolve()
type Entry = { at: number; event: string; [key: string]: string | number }

export function createDiagnosticsBuffer() {
  const entries: Entry[] = []
  function trim(now: number) {
    while (entries.length > MAX_EVENTS || (entries.length && entries[0].at < now - WINDOW_MS)) entries.shift()
  }
  return {
    add(event: string, fields: Record<string, number> = {}) {
      const at = Date.now()
      entries.push({ at, event, ...fields })
      trim(at)
    },
    recent() {
      trim(Date.now())
      return entries.slice()
    },
  }
}

export function attachDiagnostics(win: BrowserWindow) {
  const buffer = createDiagnosticsBuffer()
  const file = join(app.getPath('userData'), 'last-unresponsive.json')
  const contents = win.webContents
  let lastBeat = 0
  let lastKeyAt = 0
  let missing = false
  const report = () => ({
    version: app.getVersion(), platform: process.platform, electron: process.versions.electron,
    capturedAt: new Date().toISOString(), events: buffer.recent(),
  })
  function snapshot(event: string, fields: Record<string, number> = {}) {
    const sinceKeyMs = Date.now() - lastKeyAt
    buffer.add(event, sinceKeyMs <= WINDOW_MS ? { ...fields, sinceKeyMs } : fields)
    const json = JSON.stringify(report())
    pending = pending.then(async () => {
      await writeFile(file + '.tmp', json, 'utf8')
      await rename(file + '.tmp', file)
    }).catch(() => { buffer.add('snapshot-write-error') })
  }
  function reset() {
    lastBeat = 0
    lastKeyAt = 0
    missing = false
  }
  function heartbeat(event: Electron.IpcMainEvent, ...values: number[]) {
    if (event.sender !== contents || event.senderFrame !== contents.mainFrame || values.length !== 6
      || !values.every(n => Number.isSafeInteger(n) && n >= 0)) return
    const [inputs, inputDelayMs, longTasks, longestTaskMs, timerLagMs, errors] = values
    const now = Date.now()
    if (lastBeat && now - lastBeat < 500) return
    const gapMs = lastBeat ? now - lastBeat : 0
    lastBeat = now
    const metrics = { inputs, inputDelayMs, longTasks, longestTaskMs, timerLagMs, errors, gapMs }
    const slow = inputDelayMs >= 100 || longestTaskMs >= 150 || timerLagMs >= 250 || gapMs >= 2500
    if (!missing && gapMs >= 5000 && win.isVisible() && !win.isMinimized()) {
      snapshot('heartbeat-delayed', metrics)
    } else {
      buffer.add(errors ? 'renderer-error' : slow ? 'stall' : 'sample', metrics)
    }
    if (missing) buffer.add('heartbeat-restored', { gapMs })
    missing = false
  }
  const watchdog = setInterval(() => {
    const gapMs = Date.now() - lastBeat
    if (lastBeat && !missing && gapMs >= 5000 && win.isVisible() && !win.isMinimized()) {
      missing = true
      snapshot('heartbeat-missing', { gapMs })
    }
  }, 1000)
  powerMonitor.on('suspend', reset)
  powerMonitor.on('resume', reset)
  // Main-process timing survives even if the very first input blocks the renderer.
  contents.on('before-input-event', (_, input) => {
    if (input.type === 'keyDown') lastKeyAt = Date.now()
  })
  win.on('restore', reset)
  contents.on('did-finish-load', () => { reset(); buffer.add('loaded') })
  win.on('unresponsive', () => snapshot('unresponsive'))
  win.on('responsive', () => buffer.add('responsive'))
  contents.on('render-process-gone', (_, details) => {
    reset()
    snapshot('renderer-' + details.reason, { exitCode: details.exitCode })
  })
  ipcMain.on('diagnostics:heartbeat', heartbeat)
  ipcMain.handle('diagnostics:export', async (event, source, filter) => {
    if (event.sender !== contents || event.senderFrame !== contents.mainFrame
      || !['recent', 'incident'].includes(source) || !['all', 'stalls'].includes(filter)) return 'failed'
    try {
      await pending
      const data: ReturnType<typeof report> = source === 'incident'
        ? JSON.parse(await readFile(file, 'utf8')) : report()
      if (filter === 'stalls') data.events = data.events.filter(e => e.event !== 'sample' && e.event !== 'loaded')
      if (!data.events.length) return 'missing'
      const result = await dialog.showSaveDialog(win, {
        defaultPath: 'AlphaBase-' + source + '-' + Date.now() + '.json',
        filters: [{ name: 'JSON', extensions: ['json'] }],
      })
      if (result.canceled || !result.filePath) return 'cancelled'
      await writeFile(result.filePath, JSON.stringify(data, null, 2), 'utf8')
      return 'saved'
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'ENOENT' && source === 'incident' ? 'missing' : 'failed'
    }
  })
  win.once('closed', () => {
    clearInterval(watchdog)
    powerMonitor.off('suspend', reset)
    powerMonitor.off('resume', reset)
    ipcMain.off('diagnostics:heartbeat', heartbeat)
    ipcMain.removeHandler('diagnostics:export')
  })
}
