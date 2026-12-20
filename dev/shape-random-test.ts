// Zufallstest der Formen-Erkennung mit handgezeichnet wirkenden Strichen. Start: node dev/shape-random-test.ts
import { recognizeShape, matchArrowHead, recognizeArrowHead, recognizeBarb, type LinearGeometry } from '../src/canvas/shapeRecognize.ts'

type Pt = { x: number; y: number }
let seed = 12345
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
const r = (a: number, b: number) => a + rnd() * (b - a)

/** Handgezeichneter Zug durch Wegpunkte: runde Ecken, Wackeln, Zittern, ungleich dicht, Aufsetzhaken, Halten */
function hand(way: Pt[], opts: { hold?: boolean } = {}): Pt[] {
  // runde Ecken (Chaikin)
  let pts = way
  const rounds = 1
  for (let k = 0; k < rounds; k++) {
    const q: Pt[] = [pts[0]]
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1]
      const f = Math.min(0.3, r(6, 25) / (Math.hypot(b.x - a.x, b.y - a.y) || 1))
      q.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f }, { x: a.x + (b.x - a.x) * (1 - f), y: a.y + (b.y - a.y) * (1 - f) })
    }
    q.push(pts[pts.length - 1])
    pts = q
  }
  // dicht abtasten mit wechselnder Geschwindigkeit, Wackeln quer zur Richtung
  const out: Pt[] = []
  const amp = r(0.5, 4)
  const freq = r(0.005, 0.02)
  const phase = r(0, 6)
  let s = 0
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1]
    const l = Math.hypot(b.x - a.x, b.y - a.y)
    const step = r(1, 5)
    const n = Math.max(1, Math.ceil(l / step))
    const nx = -(b.y - a.y) / (l || 1), ny = (b.x - a.x) / (l || 1)
    for (let j = 0; j < n; j++) {
      const t = j / n
      const w = amp * Math.sin((s + l * t) * freq * 6.28 + phase)
      out.push({ x: a.x + (b.x - a.x) * t + nx * w + r(-0.8, 0.8), y: a.y + (b.y - a.y) * t + ny * w + r(-0.8, 0.8) })
    }
    s += l
  }
  out.push(pts[pts.length - 1])
  // Aufsetzhaken
  if (rnd() < 0.5) {
    const ang = r(0, 6.28), L = r(2, 8)
    out.unshift({ x: out[0].x + Math.cos(ang) * L, y: out[0].y + Math.sin(ang) * L })
  }
  if (opts.hold) {
    const e = out[out.length - 1]
    for (let i = 0; i < 40; i++) out.push({ x: e.x + r(-1, 1), y: e.y + r(-1, 1) })
  }
  return out
}

function arrowParts() {
  const A = { x: r(300, 1500), y: r(200, 800) }
  const ang = r(0, 6.28)
  const L = r(150, 600)
  const T = { x: A.x + Math.cos(ang) * L, y: A.y + Math.sin(ang) * L }
  const H = L * r(0.15, 0.4)
  const half = r(20, 45) * Math.PI / 180
  const B1 = { x: T.x - Math.cos(ang - half) * H * r(0.8, 1.2), y: T.y - Math.sin(ang - half) * H * r(0.8, 1.2) }
  const B2 = { x: T.x - Math.cos(ang + half) * H * r(0.8, 1.2), y: T.y - Math.sin(ang + half) * H * r(0.8, 1.2) }
  return { A, T, B1, B2 }
}

const single: Record<string, (p: ReturnType<typeof arrowParts>) => Pt[][]> = {
  'Schaft, Haken, zurück, Haken': ({ A, T, B1, B2 }) => [[A, T, B1, T, B2]],
  'Schaft, Dreieck': ({ A, T, B1, B2 }) => [[A, T, B1, B2, T]],
  'Schaft, Haken, Haken (Z)': ({ A, T, B1, B2 }) => [[A, T, B1, B2]],
  'Spitze zuerst': ({ A, T, B1, B2 }) => [[B1, T, B2, T, A]],
  'Schaft + ein Haken': ({ A, T, B1 }) => [[A, T, B1]],
  'Haken, dann Schaft': ({ A, T, B1 }) => [[B1, T, A]],
}
const multi: Record<string, (p: ReturnType<typeof arrowParts>) => Pt[][]> = {
  'Linie + V': ({ A, T, B1, B2 }) => [[A, T], [B1, T, B2]],
  'Linie + 2 Haken von der Spitze': ({ A, T, B1, B2 }) => [[A, T], [T, B1], [T, B2]],
  'Linie + 2 Haken zur Spitze': ({ A, T, B1, B2 }) => [[A, T], [B1, T], [B2, T]],
  'Linie + Haken + Haken (1 Zug Schaft+Haken)': ({ A, T, B1, B2 }) => [[A, T, B1], [T, B2]],
  'Spitze zuerst, dann Linie': ({ A, T, B1, B2 }) => [[T, A], [B1, T, B2]],
}

/** Wie die App: jeder Strich einzeln mit Halten / Formen-Werkzeug; Spitzen an vorhandene Linien */
function run(strokes: Pt[][], hold: boolean): string {
  const lines: LinearGeometry[] = []
  for (const w of strokes) {
    const pts = hand(w, { hold })
    const m = matchArrowHead(pts, lines)
    if (m) {
      lines[m.index] = m.geometry
      continue
    }
    const g = recognizeShape(pts)
    if (g && (g.kind === 'line' || g.kind === 'arrow')) lines.push(g as LinearGeometry)
    else return g ? g.kind : 'none'
  }
  return lines.length === 1 ? lines[0].kind : `${lines.length} Linien`
}

const N = 200
for (const [name, f] of Object.entries({ ...single, ...multi })) {
  let ok = 0
  const fails: Record<string, number> = {}
  for (let i = 0; i < N; i++) {
    const res = run(f(arrowParts()), i % 2 === 0)
    if (res === 'arrow') ok++
    else fails[res] = (fails[res] ?? 0) + 1
  }
  console.log(`${name.padEnd(45)} ${ok}/${N}`, JSON.stringify(fails))
}

// Negative: dürfen kein Pfeil werden
const neg: Record<string, () => Pt[]> = {
  Kritzel: () => { const c = { x: 800, y: 500 }; return Array.from({ length: 8 }, () => ({ x: c.x + r(-150, 150), y: c.y + r(-150, 150) })) },
  'Haken (J)': () => { const c = { x: 800, y: 300 }; const R = r(40, 100); const L = r(150, 400); const w: Pt[] = [c, { x: c.x, y: c.y + L }]; for (let k = 1; k <= 8; k++) w.push({ x: c.x - R + R * Math.cos(k / 8 * Math.PI), y: c.y + L + R * Math.sin(k / 8 * Math.PI) }); return w },
  Bogen: () => { const R = r(150, 400); return Array.from({ length: 10 }, (_, k) => ({ x: 800 + R * Math.cos(k / 9 * Math.PI * r(0.5, 1)), y: 500 + R * Math.sin(k / 9 * Math.PI * 0.8) })) },
  Zickzack: () => Array.from({ length: 6 }, (_, k) => ({ x: 400 + k * r(60, 120), y: 500 + (k % 2) * r(60, 150) })),
  'S-Kurve': () => Array.from({ length: 12 }, (_, k) => ({ x: 500 + k * 40, y: 500 + 120 * Math.sin(k / 11 * 6.28) })),
  Häkchen: () => { const s = r(60, 200); return [{ x: 500, y: 500 }, { x: 500 + s * 0.4, y: 500 + s * 0.4 }, { x: 500 + s * 1.2, y: 500 - s * 0.6 }] },
  'Häkchen rückwärts': () => { const s = r(60, 200); return [{ x: 500 + s * 1.2, y: 500 - s * 0.6 }, { x: 500 + s * 0.4, y: 500 + s * 0.4 }, { x: 500, y: 500 }] },
  'L-Ecke': () => { const s = r(100, 400); return [{ x: 500, y: 300 }, { x: 500, y: 300 + s }, { x: 500 + s * r(0.3, 1), y: 300 + s }] },
}
for (const [name, f] of Object.entries(neg)) {
  let arrows = 0
  const kinds: Record<string, number> = {}
  for (let i = 0; i < N; i++) {
    const g = recognizeShape(hand(f(), { hold: i % 2 === 0 }))
    const k = g ? g.kind : 'none'
    kinds[k] = (kinds[k] ?? 0) + 1
    if (k === 'arrow') arrows++
  }
  console.log(`NEG ${name.padEnd(41)} Pfeile: ${arrows}/${N}`, JSON.stringify(kinds))
}

// Andere Formen dürfen nicht leiden
const other: Record<string, () => Pt[]> = {
  Kreis: () => { const R = r(80, 300); const a0 = r(0, 6.28); return Array.from({ length: 25 }, (_, k) => ({ x: 900 + R * Math.cos(a0 + k / 24 * 6.4), y: 500 + R * Math.sin(a0 + k / 24 * 6.4) })) },
  Rechteck: () => { const w = r(150, 500), h = r(100, 400); return [{ x: 500, y: 300 }, { x: 500 + w, y: 300 }, { x: 500 + w, y: 300 + h }, { x: 500, y: 300 + h }, { x: 500, y: 305 }] },
  Dreieck: () => { const s = r(150, 400); return [{ x: 500, y: 600 }, { x: 500 + s / 2, y: 600 - s * 0.87 }, { x: 500 + s, y: 600 }, { x: 505, y: 600 }] },
  Linie: () => [{ x: 400, y: 400 }, { x: 400 + r(100, 800), y: 400 + r(-300, 300) }],
}
for (const [name, f] of Object.entries(other)) {
  const kinds: Record<string, number> = {}
  for (let i = 0; i < N; i++) {
    const g = recognizeShape(hand(f(), { hold: i % 2 === 0 }))
    const k = g ? g.kind : 'none'
    kinds[k] = (kinds[k] ?? 0) + 1
  }
  console.log(`FORM ${name.padEnd(40)}`, JSON.stringify(kinds))
}

if (process.env.DBG) {
  for (const [name, f] of Object.entries(single)) {
    const reasons: Record<string, number> = {}
    for (let i = 0; i < N; i++) {
      ;(globalThis as any).__r = []
      const g = recognizeShape(hand(f(arrowParts())[0], { hold: i % 2 === 0 }))
      if (g?.kind === 'arrow') continue
      const k = (g ? g.kind + ':' : '') + ((globalThis as any).__r as number[]).join('/')
      reasons[k] = (reasons[k] ?? 0) + 1
    }
    console.log('DBG', name.padEnd(35), JSON.stringify(reasons))
  }
}

if (process.env.DBG2) {
  for (const [name, f] of Object.entries(multi)) {
    const reasons: Record<string, number> = {}
    for (let i = 0; i < N; i++) {
      const lines: LinearGeometry[] = []
      const strokes = f(arrowParts())
      strokes.forEach((w, si) => {
        const pts = hand(w, { hold: i % 2 === 0 })
        const m = matchArrowHead(pts, lines)
        if (m) { lines[m.index] = m.geometry; return }
        const g = recognizeShape(pts)
        if (g && (g.kind === 'line' || g.kind === 'arrow')) { lines.push(g as LinearGeometry); return }
        const key = `s${si}:${g?.kind ?? 'none'} head=${!!recognizeArrowHead(pts)} barb=${!!recognizeBarb(pts)} lines=${lines.length}`
        reasons[key] = (reasons[key] ?? 0) + 1
      })
    }
    console.log('DBG2', name.padEnd(35), JSON.stringify(reasons))
  }
}
