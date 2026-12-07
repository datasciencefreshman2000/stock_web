import { useEffect, useState } from 'react'
import { normalizePreferences } from '../utils/dashboard'
const KEY = 'stock_web_dashboard_v1'
export function useDashboardPreferences() {
  const [preferences, update] = useState(() => {
    try { return normalizePreferences(JSON.parse(localStorage.getItem(KEY))) } catch { return normalizePreferences() }
  })
  function setPreferences(value) { update(current => normalizePreferences(typeof value === 'function' ? value(current) : value)) }
  useEffect(() => {
    try { localStorage.setItem(KEY, JSON.stringify(preferences)) } catch { /* memory only */ }
    document.documentElement.dataset.vaultTheme = preferences.theme
    document.documentElement.dataset.vaultAccent = preferences.accent
    document.documentElement.dataset.vaultDensity = preferences.compact ? 'compact' : 'comfortable'
  }, [preferences])
  return [preferences, setPreferences]
}
