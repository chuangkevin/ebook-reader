import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { Box, Button, LinearProgress, Paper, Typography } from '@mui/material'
import { useDeviceTheme } from '../theme/deviceTheme'
import { onAppUpdate, tellApp, type AppUpdateState } from '../utils/nativeApp'
import { routePath } from '../utils/navigation'
import { APP_VERSION } from '../version'

const RELOADED_KEY = 'readflix.reloaded-for'

// App 會一直留在背景，網頁不會自己重開；回到前景時網站已經換版就重新載入。
async function reloadIfSiteChanged() {
  if (document.visibilityState !== 'visible') return
  if (!['/library', '/readers'].includes(routePath(window.location.pathname))) return
  try {
    const { version } = await (await fetch('/api/', { cache: 'no-store' })).json()
    if (!version || version === APP_VERSION || sessionStorage.getItem(RELOADED_KEY) === version) return
    sessionStorage.setItem(RELOADED_KEY, version)
    window.location.reload()
  } catch {
    /* 離線：下次回到前景再試 */
  }
}

function message({ state, version, percent, note }: AppUpdateState) {
  if (state === 'loading') return `下載新版中 ${percent}%`
  if (state === 'installing') return '安裝中，裝好後 App 會關掉，請再打開'
  return note || `App 有新版 ${version}`
}

export default function AppUpdate() {
  const mode = useDeviceTheme((s) => s.mode)
  const { pathname } = useLocation()
  const [update, setUpdate] = useState<AppUpdateState | null>(null)

  useEffect(() => onAppUpdate(setUpdate), [])
  useEffect(() => tellApp('edge', { color: mode === 'dark' ? '#181a19' : '#ffffff' }), [mode])
  useEffect(() => {
    document.addEventListener('visibilitychange', reloadIfSiteChanged)
    return () => document.removeEventListener('visibilitychange', reloadIfSiteChanged)
  }, [])

  // 看書時不打擾
  if (!update || update.state === 'none' || pathname.startsWith('/reader/')) return null
  return (
    <Paper
      role="status"
      elevation={6}
      sx={{
        position: 'fixed',
        left: 16,
        right: 16,
        bottom: 16,
        maxWidth: 480,
        mx: 'auto',
        zIndex: 'snackbar',
        borderRadius: 4,
        overflow: 'hidden',
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, px: 2.5, py: 1.5, minHeight: 68 }}>
        <Typography sx={{ flex: 1 }}>{message(update)}</Typography>
        {update.state === 'ready' && (
          <Button variant="contained" onClick={() => tellApp('update')}>
            更新
          </Button>
        )}
      </Box>
      {update.state === 'loading' && <LinearProgress variant="determinate" value={update.percent} />}
    </Paper>
  )
}
