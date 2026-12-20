import { useEffect, useState } from 'react'
import type { StrokeTool, TextAlign } from '../model/types'

export type ToolId = StrokeTool | 'shape' | 'text' | 'eraser' | 'lasso'
/** Werkzeuge mit Farbe und Stärke (beim Text: Schriftgröße) */
export type ColorTool = StrokeTool | 'shape' | 'text'

export function hasColor(id: ToolId): id is ColorTool {
  return id !== 'eraser' && id !== 'lasso'
}
export type EraserMode = 'stroke' | 'partial'

export interface ToolSettings {
  color: string
  width: number
}

/** Text-Werkzeug: width = Schriftgröße in Slide-Einheiten */
export interface TextToolSettings extends ToolSettings {
  bold: boolean
  italic: boolean
  align: TextAlign
}

export type TextStyle = Pick<TextToolSettings, 'bold' | 'italic' | 'align'>

export interface ToolState {
  active: ToolId
  pen: ToolSettings
  marker: ToolSettings
  pencil: ToolSettings
  /** Formen-Werkzeug: jeder Strich wird nach dem Absetzen in eine Form umgewandelt */
  shape: ToolSettings
  /** Text: Format für neue Textboxen und die gerade bearbeitete */
  text: TextToolSettings
  /** Radierer: width = Durchmesser in Slide-Einheiten */
  eraser: { width: number; mode: EraserMode }
  /** „Meine Farben“: gespeicherte eigene Farben, neueste zuerst */
  recentColors: string[]
}

/** Das gerade aktive Werkzeug mit seinen Einstellungen – das braucht die Zeichenfläche. */
export interface ActiveTool {
  id: ToolId
  color: string
  width: number
  eraserMode: EraserMode
  text: TextStyle
}

export const STANDARD_COLORS = [
  '#1d1d1f', // Schwarz
  '#8e8e93', // Grau
  '#ffffff', // Weiß
  '#e5484d', // Rot
  '#f76b15', // Orange
  '#ffc53d', // Gelb
  '#30a46c', // Grün
  '#2f5bea', // Blau
  '#8e4ec6', // Violett
  '#a1662f', // Braun
]

export interface WidthSpec {
  presets: [number, number, number]
  min: number
  max: number
}

/** Breiten in Slide-Einheiten (1920 × 1080). */
export const WIDTHS: Record<ToolId, WidthSpec> = {
  pen: { presets: [4, 8, 16], min: 1, max: 40 },
  marker: { presets: [16, 28, 48], min: 6, max: 96 },
  pencil: { presets: [3, 6, 10], min: 1, max: 24 },
  shape: { presets: [4, 8, 16], min: 1, max: 40 },
  text: { presets: [36, 56, 88], min: 12, max: 240 },
  lasso: { presets: [0, 0, 0], min: 0, max: 0 },
  eraser: { presets: [12, 32, 80], min: 4, max: 200 },
}

export const TOOL_LABELS: Record<ToolId, string> = {
  pen: 'Stift',
  marker: 'Marker',
  pencil: 'Bleistift',
  shape: 'Formen',
  text: 'Text',
  eraser: 'Radierer',
  lasso: 'Lasso',
}

export const MARKER_OPACITY = 0.4
const MAX_CUSTOM = 12

const DEFAULTS: ToolState = {
  active: 'pen',
  pen: { color: '#1d1d1f', width: 8 },
  marker: { color: '#ffc53d', width: 28 },
  pencil: { color: '#1d1d1f', width: 6 },
  shape: { color: '#2f5bea', width: 6 },
  text: { color: '#1d1d1f', width: 56, bold: false, italic: false, align: 'left' },
  eraser: { width: 32, mode: 'stroke' },
  recentColors: [],
}

const STORAGE_KEY = 'presentdrawing.tools.v1'

function load(): ToolState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const saved = JSON.parse(raw)
      return { ...DEFAULTS, ...saved, text: { ...DEFAULTS.text, ...saved.text } }
    }
  } catch {
    // ungültige Daten: Standardwerte
  }
  return DEFAULTS
}

export function activeTool(state: ToolState): ActiveTool {
  const { bold, italic, align } = state.text
  const base = { eraserMode: state.eraser.mode, text: { bold, italic, align } }
  if (state.active === 'eraser') return { ...base, id: 'eraser', color: '#000000', width: state.eraser.width }
  if (state.active === 'lasso') return { ...base, id: 'lasso', color: '#000000', width: 0 }
  const t = state[state.active]
  return { ...base, id: state.active, color: t.color, width: t.width }
}

/** Werkzeugzustand; jedes Werkzeug merkt sich Farbe und Stärke (lokal gespeichert). */
export function useTools() {
  const [state, setState] = useState<ToolState>(load)

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  }, [state])

  const actions = {
    select: (active: ToolId) => setState((s) => ({ ...s, active })),
    setColor: (color: string) =>
      setState((s) => (hasColor(s.active) ? { ...s, [s.active]: { ...s[s.active], color } } : s)),
    /** Eigene Farbe zu „Meine Farben“ hinzufügen (vorne) */
    saveCustomColor: (color: string) =>
      setState((s) => ({
        ...s,
        recentColors: [color, ...s.recentColors.filter((c) => c !== color)].slice(0, MAX_CUSTOM),
      })),
    removeCustomColor: (color: string) =>
      setState((s) => ({ ...s, recentColors: s.recentColors.filter((c) => c !== color) })),
    setWidth: (width: number) =>
      setState((s) => (s.active === 'lasso' ? s : { ...s, [s.active]: { ...s[s.active], width } })),
    setEraserMode: (mode: EraserMode) => setState((s) => ({ ...s, eraser: { ...s.eraser, mode } })),
    /** Format des Text-Werkzeugs ändern (gilt auch für die gerade bearbeitete Textbox) */
    setTextStyle: (patch: Partial<TextToolSettings>) => setState((s) => ({ ...s, text: { ...s.text, ...patch } })),
  }

  return [state, actions] as const
}
