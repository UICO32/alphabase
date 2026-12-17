import ReactDOM from 'react-dom/client'
import App from './App'
import { initAPI } from './utils/api'
import { initTheme } from './theme'
import { startSystemThemeSync } from './stores/themeStore'
import { useLibraryStore } from './stores/libraryStore'
import { applyContentFont } from './theme/contentFonts'
import './index.css'

;(window as any).__appStartTs = performance.now()

initAPI()
initTheme()
startSystemThemeSync()
applyContentFont(useLibraryStore.getState().contentFontFamily)
useLibraryStore.persist.onFinishHydration?.(() => {
  applyContentFont(useLibraryStore.getState().contentFontFamily)
})

ReactDOM.createRoot(document.getElementById('root')!).render(
  <App />
)
