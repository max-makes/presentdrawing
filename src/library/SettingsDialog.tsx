import { useEffect, useState } from 'react'
import { createPerformanceTestPresentation } from '../dev/perfData'
import { META_LAST_BACKUP, getMeta } from '../storage/db'
import { formatDate } from './format'

/** Einstellungen – in M8 kommen API-Schlüssel, Modell-ID und Verbindungstest dazu. */
export default function SettingsDialog({ onClose, onChanged }: { onClose(): void; onChanged(): void }) {
  const [creating, setCreating] = useState(false)
  const [lastBackup, setLastBackup] = useState<number | undefined>()
  const [persisted, setPersisted] = useState<boolean | null>(null)
  const [usage, setUsage] = useState<string>('')

  useEffect(() => {
    void getMeta<number>(META_LAST_BACKUP).then(setLastBackup)
    void navigator.storage?.persisted?.().then(setPersisted)
    void navigator.storage?.estimate?.().then((e) => {
      if (e.usage !== undefined) setUsage(`${(e.usage / 1024 / 1024).toFixed(1)} MB belegt`)
    })
  }, [])

  return (
    <div className="dialog-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog settings" role="dialog" aria-modal="true" aria-label="Einstellungen">
        <h2>Einstellungen</h2>
        <dl className="settings-list">
          <dt>Letztes Backup</dt>
          <dd>{lastBackup ? formatDate(lastBackup) : 'noch keines'}</dd>
          <dt>Dauerhafter Speicher</dt>
          <dd>
            {persisted === null ? 'unbekannt' : persisted ? 'aktiv – Safari löscht die Daten nicht von selbst' : 'nicht bestätigt'}
          </dd>
          <dt>Speicher</dt>
          <dd>{usage || '–'}</dd>
          <dt>Version</dt>
          <dd>{__APP_VERSION__}</dd>
        </dl>
        <p className="hint">KI-Einstellungen (API-Schlüssel, Modell) folgen in Meilenstein 8.</p>
        <div className="settings-dev">
          <div className="panel-label">Für Tests</div>
          <button
            className="btn"
            disabled={creating}
            onClick={async () => {
              setCreating(true)
              await createPerformanceTestPresentation()
              setCreating(false)
              onChanged()
              onClose()
            }}
          >
            {creating ? 'Wird angelegt …' : 'Testpräsentation 20 × 200 Striche anlegen'}
          </button>
        </div>
        <div className="dialog-actions">
          <button className="btn btn-primary" onClick={onClose}>
            Fertig
          </button>
        </div>
      </div>
    </div>
  )
}
