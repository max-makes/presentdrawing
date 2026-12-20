import { useEffect, useState } from 'react'
import { createPerformanceTestPresentation } from '../dev/perfData'
import { META_LAST_BACKUP, getMeta } from '../storage/db'
import { formatDate } from './format'
import { AiError, testConnection } from '../ai/client'
import { DEFAULT_MODEL, getAiSettings, saveAiSettings } from '../ai/settings'
import { getFingerDraw, setFingerDraw } from '../storage/prefs'

/** Einstellungen: KI (API-Schlüssel, Modell, Verbindungstest), Zeichnen, Speicher */
export default function SettingsDialog({ onClose, onChanged }: { onClose(): void; onChanged(): void }) {
  const [creating, setCreating] = useState(false)
  const [lastBackup, setLastBackup] = useState<number | undefined>()
  const [persisted, setPersisted] = useState<boolean | null>(null)
  const [usage, setUsage] = useState<string>('')
  const [apiKey, setApiKey] = useState('')
  const [model, setModel] = useState(DEFAULT_MODEL)
  const [showKey, setShowKey] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [test, setTest] = useState<{ state: 'idle' | 'busy' | 'ok' | 'error'; text?: string }>({ state: 'idle' })
  const [finger, setFinger] = useState(getFingerDraw)

  useEffect(() => {
    void getMeta<number>(META_LAST_BACKUP).then(setLastBackup)
    void getAiSettings().then((s) => {
      setApiKey(s.apiKey)
      setModel(s.model)
      setLoaded(true)
    })
    void navigator.storage?.persisted?.().then(setPersisted)
    void navigator.storage?.estimate?.().then((e) => {
      if (e.usage !== undefined) setUsage(`${(e.usage / 1024 / 1024).toFixed(1)} MB belegt`)
    })
  }, [])

  // Änderungen sofort lokal speichern (nur im Gerät, nie im Backup)
  useEffect(() => {
    if (loaded) void saveAiSettings({ apiKey, model })
  }, [apiKey, model, loaded])

  const runTest = async () => {
    setTest({ state: 'busy' })
    try {
      await saveAiSettings({ apiKey, model })
      const name = await testConnection()
      setTest({ state: 'ok', text: `Verbindung klappt – Modell „${name}“ ist verfügbar.` })
    } catch (e) {
      setTest({ state: 'error', text: e instanceof AiError ? e.message : String(e) })
    }
  }

  return (
    <div className="dialog-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog settings" role="dialog" aria-modal="true" aria-label="Einstellungen">
        <h2>Einstellungen</h2>
        <div className="panel-label">KI (Claude)</div>
        <label className="settings-field">
          <span>API-Schlüssel</span>
          <span className="settings-key">
            <input
              className="dialog-input"
              type={showKey ? 'text' : 'password'}
              value={apiKey}
              placeholder="sk-ant-…"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              onChange={(e) => {
                setApiKey(e.target.value)
                setTest({ state: 'idle' })
              }}
            />
            <button type="button" className="btn" onClick={() => setShowKey(!showKey)}>
              {showKey ? 'Verbergen' : 'Zeigen'}
            </button>
          </span>
        </label>
        <label className="settings-field">
          <span>Modell-ID</span>
          <input
            className="dialog-input"
            value={model}
            placeholder={DEFAULT_MODEL}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            onChange={(e) => {
              setModel(e.target.value)
              setTest({ state: 'idle' })
            }}
            onBlur={() => !model.trim() && setModel(DEFAULT_MODEL)}
          />
        </label>
        <div className="settings-test">
          <button className="btn" disabled={test.state === 'busy' || !apiKey.trim()} onClick={() => void runTest()}>
            {test.state === 'busy' ? 'Wird getestet …' : 'Verbindung testen'}
          </button>
          {test.text && <span className={test.state === 'ok' ? 'test-ok' : 'test-error'}>{test.text}</span>}
        </div>
        <p className="hint">
          Der Schlüssel bleibt nur auf diesem Gerät. Er wird nicht ins Backup übernommen. Einen Schlüssel gibt es in der Claude Console
          (platform.claude.com) unter „API Keys“.
        </p>
        <div className="panel-label">Zeichnen</div>
        <label className="switch-row">
          <span>Mit Finger zeichnen</span>
          <input
            type="checkbox"
            className="switch"
            checked={finger}
            onChange={(e) => {
              setFinger(e.target.checked)
              setFingerDraw(e.target.checked)
            }}
          />
        </label>
        <div className="panel-label">Speicher</div>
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
