import { useEffect, useRef, useState, useSyncExternalStore } from 'react'

/**
 * Einfache modale Dialoge (Bestätigen, Texteingabe, Auswahl) als Promise.
 * <DialogHost /> wird einmal in App eingebunden.
 */

interface Option<T> {
  label: string
  value: T
  kind?: 'primary' | 'danger' | 'default'
}

interface DialogRequest {
  title: string
  message?: string
  input?: { value: string; placeholder?: string }
  options: Option<unknown>[]
  /** Wert bei Abbrechen (Tippen neben den Dialog) */
  cancelValue: unknown
  resolve(value: unknown, input?: string): void
}

let current: DialogRequest | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

function open<T>(req: Omit<DialogRequest, 'resolve'>): Promise<{ value: T; input?: string }> {
  return new Promise((resolve) => {
    current = {
      ...req,
      resolve: (value, input) => {
        current = null
        emit()
        resolve({ value: value as T, input })
      },
    }
    emit()
  })
}

export async function confirmDialog(opts: {
  title: string
  message?: string
  confirmLabel: string
  danger?: boolean
}): Promise<boolean> {
  const { value } = await open<boolean>({
    title: opts.title,
    message: opts.message,
    options: [
      { label: 'Abbrechen', value: false },
      { label: opts.confirmLabel, value: true, kind: opts.danger ? 'danger' : 'primary' },
    ],
    cancelValue: false,
  })
  return value
}

export async function promptDialog(opts: {
  title: string
  value: string
  confirmLabel?: string
}): Promise<string | null> {
  const { value, input } = await open<boolean>({
    title: opts.title,
    input: { value: opts.value },
    options: [
      { label: 'Abbrechen', value: false },
      { label: opts.confirmLabel ?? 'OK', value: true, kind: 'primary' },
    ],
    cancelValue: false,
  })
  return value ? (input ?? '').trim() : null
}

export async function choiceDialog<T>(opts: {
  title: string
  message?: string
  options: Option<T>[]
  cancelValue: T
}): Promise<T> {
  const { value } = await open<T>(opts as Omit<DialogRequest, 'resolve'>)
  return value
}

export async function alertDialog(title: string, message?: string) {
  await open({ title, message, options: [{ label: 'OK', value: true, kind: 'primary' }], cancelValue: true })
}

export function DialogHost() {
  const req = useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => current,
  )
  const [text, setText] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (req?.input) {
      setText(req.input.value)
      setTimeout(() => inputRef.current?.select(), 50)
    }
  }, [req])

  if (!req) return null
  const primary = req.options.find((o) => o.kind === 'primary') ?? req.options[req.options.length - 1]

  return (
    <div className="dialog-backdrop" onPointerDown={(e) => e.target === e.currentTarget && req.resolve(req.cancelValue)}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={req.title}>
        <h2>{req.title}</h2>
        {req.message && <p>{req.message}</p>}
        {req.input && (
          <input
            ref={inputRef}
            className="dialog-input"
            value={text}
            placeholder={req.input.placeholder}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && req.resolve(primary.value, text)}
          />
        )}
        <div className={`dialog-actions ${req.options.length > 2 ? 'stacked' : ''}`}>
          {req.options.map((o, i) => (
            <button key={i} className={`btn ${o.kind === 'primary' ? 'btn-primary' : o.kind === 'danger' ? 'btn-danger' : ''}`} onClick={() => req.resolve(o.value, text)}>
              {o.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
