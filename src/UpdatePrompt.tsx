import { useRegisterSW } from 'virtual:pwa-register/react'

/** Zeigt einen Hinweis, wenn eine neue Version der App bereitliegt oder die App offline-fähig ist. */
export default function UpdatePrompt() {
  const {
    offlineReady: [offlineReady, setOfflineReady],
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW()

  if (!offlineReady && !needRefresh) return null

  const close = () => {
    setOfflineReady(false)
    setNeedRefresh(false)
  }

  return (
    <div className="toast" role="status">
      <span>{needRefresh ? 'Neue Version verfügbar.' : 'App ist jetzt offline nutzbar.'}</span>
      {needRefresh && (
        <button className="btn btn-primary" onClick={() => updateServiceWorker(true)}>
          Aktualisieren
        </button>
      )}
      <button className="btn" onClick={close}>
        Schließen
      </button>
    </div>
  )
}
