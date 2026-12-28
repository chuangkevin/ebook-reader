// Android App（android/）注入的通道；一般瀏覽器沒有。
interface NativeApp {
  postMessage: (message: string) => void
  onmessage: ((event: MessageEvent<string>) => void) | null
}

export interface AppUpdateState {
  state: 'none' | 'ready' | 'loading' | 'installing'
  version: string
  percent: number
  note: string
}

const app = (window as Window & { readflixApp?: NativeApp }).readflixApp

export const inApp = !!app

export function tellApp(op: string, extra: Record<string, unknown> = {}) {
  app?.postMessage(JSON.stringify({ op, ...extra }))
}

export function onAppUpdate(listener: (state: AppUpdateState) => void) {
  if (!app) return () => {}
  app.onmessage = (event) => {
    const message = JSON.parse(event.data)
    if (message.op === 'update') listener(message)
  }
  tellApp('hello')
  return () => {
    app.onmessage = null
  }
}
