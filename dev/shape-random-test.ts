// Zufallstest der Formen-Erkennung mit handgezeichnet wirkenden Strichen. Start: node dev/shape-random-test.ts
import { recognizeShape, matchArrowHead, shapeTargets, strokeTargets, type HeadTarget } from '../src/canvas/shapeRecognize.ts'
import type { ShapeGeometry } from '../src/model/types.ts'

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
      const f = Math.min(0.2, r(4, 15) / (Math.hypot(b.x - a.x, b.y - a.y) || 1))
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

type Bend = 'gerade' | 'Bogen' | 'S-Kurve'

/** Pfeil-Bauteile: Schaft-Wegpunkte S (A … T), Spitze T, Widerhaken B1/B2 entlang der Endrichtung */
function arrowParts(bend: Bend = 'gerade') {
  const A = { x: r(300, 1500), y: r(200, 800) }
  const ang0 = r(0, 6.28)
  const L = r(150, 600)
  const T = { x: A.x + Math.cos(ang0) * L, y: A.y + Math.sin(ang0) * L }
  let S: Pt[] = [A, T]
  let ang = ang0
  if (bend !== 'gerade') {
    const nx = -Math.sin(ang0), ny = Math.cos(ang0)
    const o1 = L * r(0.2, 0.45) * (rnd() < 0.5 ? 1 : -1)
    const o2 = bend === 'Bogen' ? o1 : -o1 * r(0.7, 1.1)
    const c1 = { x: A.x + (T.x - A.x) / 3 + nx * o1, y: A.y + (T.y - A.y) / 3 + ny * o1 }
    const c2 = { x: A.x + (T.x - A.x) * 2 / 3 + nx * o2, y: A.y + (T.y - A.y) * 2 / 3 + ny * o2 }
    S = Array.from({ length: 17 }, (_, i) => {
      const t = i / 16, u = 1 - t
      return { x: u * u * u * A.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * T.x, y: u * u * u * A.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * T.y }
    })
    ang = Math.atan2(T.y - c2.y, T.x - c2.x)
  }
  const H = L * r(0.15, 0.35)
  const half = r(20, 45) * Math.PI / 180
  const B1 = { x: T.x - Math.cos(ang - half) * H * r(0.8, 1.2), y: T.y - Math.sin(ang - half) * H * r(0.8, 1.2) }
  const B2 = { x: T.x - Math.cos(ang + half) * H * r(0.8, 1.2), y: T.y - Math.sin(ang + half) * H * r(0.8, 1.2) }
  return { A, T, B1, B2, S, R: [...S].reverse() }
}

type Parts = ReturnType<typeof arrowParts>
const single: Record<string, (p: Parts) => Pt[][]> = {
  'Schaft, Haken, zurück, Haken': ({ S, T, B1, B2 }) => [[...S, B1, T, B2]],
  'Schaft, Dreieck': ({ S, T, B1, B2 }) => [[...S, B1, B2, T]],
  'Schaft, Haken, Haken (Z)': ({ S, B1, B2 }) => [[...S, B1, B2]],
  'Spitze zuerst': ({ R, T, B1, B2 }) => [[B1, T, B2, ...R]],
  'Schaft + ein Haken': ({ S, B1 }) => [[...S, B1]],
  'Haken, dann Schaft': ({ R, B1 }) => [[B1, ...R]],
}
const multi: Record<string, (p: Parts) => Pt[][]> = {
  'Linie + V': ({ S, T, B1, B2 }) => [S, [B1, T, B2]],
  'Linie + 2 Haken von der Spitze': ({ S, T, B1, B2 }) => [S, [T, B1], [T, B2]],
  'Linie + 2 Haken zur Spitze': ({ S, T, B1, B2 }) => [S, [B1, T], [B2, T]],
  'Linie + Haken + Haken (1 Zug Schaft+Haken)': ({ S, T, B1, B2 }) => [[...S, B1], [T, B2]],
  'Spitze zuerst, dann Linie': ({ R, T, B1, B2 }) => [R, [B1, T, B2]],
}

type El = { geometry?: ShapeGeometry; points?: Pt[] }

/** Wie die App: jeder Strich einzeln mit Halten / Formen-Werkzeug; Spitzen an Linien, Pfeile und freie Striche */
function run(strokes: Pt[][], hold: boolean): string {
  const els: El[] = []
  for (const w of strokes) {
    const pts = hand(w, { hold })
    const owners: number[] = []
    const targets: HeadTarget[] = []
    els.forEach((el, i) => {
      for (const t of el.geometry ? shapeTargets(el.geometry) : strokeTargets(el.points!)) {
        owners.push(i)
        targets.push(t)
      }
    })
    const m = matchArrowHead(pts, targets)
    if (m !== null) {
      els[owners[m]] = { geometry: targets[m].geometry }
      continue
    }
    const g = recognizeShape(pts)
    els.push(g ? { geometry: g } : { points: pts })
  }
  return els.length === 1 ? els[0].geometry?.kind ?? 'Strich' : `${els.length} Elemente`
}

const N = 200
for (const bend of ['gerade', 'Bogen', 'S-Kurve'] as Bend[]) {
  const want = bend === 'gerade' ? 'arrow' : 'curvedArrow'
  for (const [name, f] of Object.entries({ ...single, ...multi })) {
    let ok = 0
    const fails: Record<string, number> = {}
    for (let i = 0; i < N; i++) {
      const res = run(f(arrowParts(bend)), i % 2 === 0)
      if (res === want) ok++
      else fails[res] = (fails[res] ?? 0) + 1
    }
    console.log(`${(bend + ': ' + name).padEnd(52)} ${String(ok).padStart(3)}/${N}`, JSON.stringify(fails))
  }
}

// Negative: dürfen kein Pfeil werden
const neg: Record<string, () => Pt[]> = {
  Kritzel: () => { const c = { x: 800, y: 500 }; return Array.from({ length: 8 }, () => ({ x: c.x + r(-150, 150), y: c.y + r(-150, 150) })) },
  'Haken (J)': () => { const c = { x: 800, y: 300 }; const R = r(40, 100); const L = r(150, 400); const w: Pt[] = [c, { x: c.x, y: c.y + L }]; for (let k = 1; k <= 8; k++) w.push({ x: c.x - R + R * Math.cos(k / 8 * Math.PI), y: c.y + L + R * Math.sin(k / 8 * Math.PI) }); return w },
  'Bogen (zittrig)': () => { const R = r(150, 400); return Array.from({ length: 10 }, (_, k) => ({ x: 800 + R * Math.cos(k / 9 * Math.PI * r(0.5, 1)), y: 500 + R * Math.sin(k / 9 * Math.PI * 0.8) })) },
  'Bogen (sauber)': () => { const R = r(150, 400), a = r(1, 3); return Array.from({ length: 16 }, (_, k) => ({ x: 800 + R * Math.cos(k / 15 * a), y: 500 + R * Math.sin(k / 15 * a) })) },
  Zickzack: () => Array.from({ length: 6 }, (_, k) => ({ x: 400 + k * r(60, 120), y: 500 + (k % 2) * r(60, 150) })),
  'S-Kurve': () => Array.from({ length: 12 }, (_, k) => ({ x: 500 + k * 40, y: 500 + 120 * Math.sin(k / 11 * 6.28) })),
  Wellenlinie: () => Array.from({ length: 30 }, (_, k) => ({ x: 400 + k * 25, y: 500 + 60 * Math.sin(k / 29 * 6.28 * r(2, 3)) })),
  Häkchen: () => { const s = r(60, 200); return [{ x: 500, y: 500 }, { x: 500 + s * 0.4, y: 500 + s * 0.4 }, { x: 500 + s * 1.2, y: 500 - s * 0.6 }] },
  'Häkchen rückwärts': () => { const s = r(60, 200); return [{ x: 500 + s * 1.2, y: 500 - s * 0.6 }, { x: 500 + s * 0.4, y: 500 + s * 0.4 }, { x: 500, y: 500 }] },
  'L-Ecke': () => { const s = r(100, 400); return [{ x: 500, y: 300 }, { x: 500, y: 300 + s }, { x: 500 + s * r(0.3, 1), y: 300 + s }] },
  'Spirale': () => Array.from({ length: 30 }, (_, k) => { const a = k / 29 * 4 * Math.PI, R = 30 + k * 8; return { x: 800 + R * Math.cos(a), y: 500 + R * Math.sin(a) } }),
}
for (const [name, f] of Object.entries(neg)) {
  let arrows = 0
  const kinds: Record<string, number> = {}
  for (let i = 0; i < N; i++) {
    const g = recognizeShape(hand(f(), { hold: i % 2 === 0 }))
    const k = g ? g.kind : 'none'
    kinds[k] = (kinds[k] ?? 0) + 1
    if (k === 'arrow' || k === 'curvedArrow') arrows++
  }
  console.log(`NEG ${name.padEnd(48)} Pfeile: ${arrows}/${N}`, JSON.stringify(kinds))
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
