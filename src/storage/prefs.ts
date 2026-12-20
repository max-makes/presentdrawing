/** Geräte-Einstellungen, die synchron gebraucht werden (localStorage) */
const FINGER_DRAW_KEY = 'presentdrawing.fingerDraw.v1'

/** „Mit Finger zeichnen“ (Standard: aus – Finger verschieben und zoomen nur) */
export function getFingerDraw(): boolean {
  return localStorage.getItem(FINGER_DRAW_KEY) === '1'
}

export function setFingerDraw(on: boolean) {
  localStorage.setItem(FINGER_DRAW_KEY, on ? '1' : '0')
}
