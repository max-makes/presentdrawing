import { useEffect, useState, useSyncExternalStore } from 'react'
import { alertDialog, choiceDialog } from '../ui/dialog'
import { AiError, type AiUsage } from './client'
import { getAiSettings, hasAiConsent, setAiConsent, type AiFunction } from './settings'

/**
 * Gemeinsamer Ablauf aller KI-Funktionen: Zustimmung beim ersten Aufruf, Ladeanzeige mit
 * „Abbrechen“, verständliche Fehlermeldung, danach kurz die verbrauchten Tokens.
 * <AiHost /> wird einmal in App eingebunden.
 */

/** Welche Daten jede Funktion an Anthropic schickt (Hinweis vor dem ersten Aufruf) */
const CONSENT_TEXT: Record<AiFunction, { title: string; data: string }> = {
  outline: { title: 'Gliederung mit KI', data: 'Thema, Stichworte, Zielgruppe und die gewünschte Anzahl Slides' },
  handwriting: { title: 'Text aus Handschrift', data: 'ein Bild der ausgewählten Striche' },
  design: { title: 'Ideen für diese Slide', data: 'ein Bild der aktuellen Slide, ihre Texte und den Titel der Präsentation' },
  sketch: { title: 'Skizze verbessern', data: 'ein Bild der ausgewählten Striche und ihre Punkte, Farben und Stärken' },
}

interface Busy {
  label: string
  abort(): void
}

let busy: Busy | null = null
let usage: { text: string; token: number } | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

function formatUsage(u: AiUsage) {
  const n = (x: number) => x.toLocaleString('de-DE')
  return `Verbraucht: ${n(u.input)} Eingabe- und ${n(u.output)} Ausgabe-Tokens`
}

export function showUsage(u: AiUsage) {
  usage = { text: formatUsage(u), token: Date.now() }
  emit()
}

/** Fragt beim ersten Aufruf einer Funktion nach Zustimmung; false = abgebrochen */
async function ensureConsent(fn: AiFunction): Promise<boolean> {
  if (await hasAiConsent(fn)) return true
  const t = CONSENT_TEXT[fn]
  const { model } = await getAiSettings()
  const ok = await choiceDialog({
    title: `${t.title}: Daten an Anthropic`,
    message:
      `Für diese Funktion schickt die App ${t.data} über deinen API-Schlüssel an Anthropic (Claude, Modell ${model}). ` +
      'Anthropic verarbeitet die Daten, um die Antwort zu erzeugen. Andere Slides und Präsentationen bleiben auf dem Gerät. ' +
      'Die Zustimmung gilt für diese Funktion und wird nur einmal abgefragt.',
    options: [
      { label: 'Abbrechen', value: false },
      { label: 'Zulassen', value: true, kind: 'primary' },
    ],
    cancelValue: false,
  })
  if (ok) await setAiConsent(fn)
  return ok
}

/**
 * Führt eine KI-Anfrage aus. Gibt das Ergebnis zurück oder null bei Abbruch und Fehlern
 * (dann wurde eine Meldung gezeigt; an der Präsentation ändert sich nichts).
 */
export async function runAi<T>(
  fn: AiFunction,
  label: string,
  task: (signal: AbortSignal) => Promise<{ data: T; usage: AiUsage }>,
): Promise<T | null> {
  if (busy) return null
  const { apiKey } = await getAiSettings()
  if (!apiKey) {
    await alertDialog('Kein API-Schlüssel', 'Bitte zuerst in den Einstellungen (Bibliothek → Zahnrad) einen API-Schlüssel eintragen.')
    return null
  }
  if (!(await ensureConsent(fn))) return null
  const ctrl = new AbortController()
  busy = { label, abort: () => ctrl.abort() }
  emit()
  try {
    const r = await task(ctrl.signal)
    showUsage(r.usage)
    return r.data
  } catch (e) {
    busy = null
    emit()
    if (ctrl.signal.aborted || (e instanceof AiError && e.aborted)) return null
    const msg = e instanceof AiError ? e.message : `Unerwarteter Fehler: ${String((e as Error)?.message ?? e)}`
    await alertDialog('KI-Funktion fehlgeschlagen', msg)
    return null
  } finally {
    busy = null
    emit()
  }
}

export function AiHost() {
  const b = useSyncExternalStore(subscribe, () => busy)
  const u = useSyncExternalStore(subscribe, () => usage)
  const [visible, setVisible] = useState<string | null>(null)

  useEffect(() => {
    if (!u) return
    setVisible(u.text)
    const t = setTimeout(() => setVisible(null), 5000)
    return () => clearTimeout(t)
  }, [u?.token])

  return (
    <>
      {b && (
        <div className="dialog-backdrop">
          <div className="dialog ai-busy" role="status">
            <div className="ai-spinner" aria-hidden="true" />
            <div className="ai-busy-text">
              <strong>{b.label}</strong>
              <span>Claude arbeitet …</span>
            </div>
            <button className="btn" onClick={b.abort}>
              Abbrechen
            </button>
          </div>
        </div>
      )}
      {visible && (
        <div className="toast ai-usage" role="status" onClick={() => setVisible(null)}>
          <span>{visible}</span>
        </div>
      )}
    </>
  )
}
