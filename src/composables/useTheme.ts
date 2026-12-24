import { ref } from 'vue'

export type Theme = 'dark' | 'light'

const STORAGE_KEY = 'wzry-bp:theme'
const THEME_COLORS: Record<Theme, string> = {
  dark: '#102347',
  light: '#eef3fa',
}

function readStoredTheme(): Theme {
  if (typeof window === 'undefined') return 'dark'
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY)
    if (saved === 'light' || saved === 'dark') return saved
  } catch {
    // 浏览器禁用 storage 时回退默认深色
  }
  const attr = document.documentElement.dataset.theme
  return attr === 'light' ? 'light' : 'dark'
}

function applyTheme(next: Theme) {
  if (typeof document === 'undefined') return
  document.documentElement.dataset.theme = next
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (meta) meta.content = THEME_COLORS[next]
}

const theme = ref<Theme>(readStoredTheme())
applyTheme(theme.value)

export function useTheme() {
  function setTheme(next: Theme) {
    if (theme.value === next) return
    theme.value = next
    applyTheme(next)
    try {
      window.localStorage.setItem(STORAGE_KEY, next)
    } catch {
      // 存储不可用时仅在当前会话生效
    }
  }

  function toggleTheme() {
    setTheme(theme.value === 'dark' ? 'light' : 'dark')
  }

  return {
    theme,
    setTheme,
    toggleTheme,
  }
}
