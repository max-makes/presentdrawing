import { useEffect, useState } from 'react'
import UpdatePrompt from './UpdatePrompt'

function useOnline() {
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])
  return online
}

function isStandalone() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

export default function App() {
  const online = useOnline()
  const standalone = isStandalone()

  return (
    <div className="app">
      <header className="topbar">
        <h1>Presentdrawing</h1>
      </header>
      <main className="placeholder">
        <p className="lead">Grundgerüst – Meilenstein 1</p>
        <ul className="status">
          <li>
            Verbindung: <strong>{online ? 'online' : 'offline'}</strong>
          </li>
          <li>
            Gestartet als: <strong>{standalone ? 'Home-Bildschirm-App' : 'Browser-Tab'}</strong>
          </li>
          <li>
            Version: <strong>{__APP_VERSION__}</strong>
          </li>
        </ul>
        {!standalone && (
          <p className="hint">
            Zum Installieren in Safari auf „Teilen“ tippen und „Zum Home-Bildschirm“ wählen.
          </p>
        )}
      </main>
      <UpdatePrompt />
    </div>
  )
}
