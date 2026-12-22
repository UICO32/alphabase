import { rmSync } from 'node:fs'
import { resolve } from 'node:path'

// Vite 的多次构建会在 dist-electron 留下带 hash 的旧 chunk，打包前必须清掉。
rmSync(resolve('dist-electron'), { recursive: true, force: true })
