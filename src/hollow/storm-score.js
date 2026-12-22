import { sampleRate } from './score.js'
import { gusts, STORM } from './storm.js'

// The winter storm, made from filtered noise: a low roar, four howling voices
// that whirl round the listener as they rise and fall, and the hiss of snow.
const { sin, cos, PI, exp, abs, max, sqrt, round, tanh } = Math
const tau = 2 * PI

function random(seed) {
  return () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296) * 2 - 1
}
/** A resonant filter whose note can move while it rings. */
function resonator() {
  let low = 0
  let band = 0
  return (x, hz, q) => {
    const f = 2 * sin((PI * hz) / sampleRate / 1)
    const high = x - low - band / q
    band += f * high
    low += f * band
    return band / sqrt(q)
  }
}
const lowpass = () => {
  let y = 0
  return (x, hz) => (y += (1 - exp((-tau * hz) / sampleRate)) * (x - y))
}

// A voice: its note in a lull, how far a gust bends it, how sharp, how loud,
// how many times it circles the listener per loop, and where it starts.
const VOICES = [
  [196, 0.5, 26, 1, 2, 0],
  [311, 0.62, 34, 0.85, -3, 2],
  [466, 0.7, 40, 0.62, 4, 4],
  [740, 0.55, 46, 0.34, -5, 1],
]

/**
 * One loop of storm as [left, right]. Indoors the walls take the top off it,
 * the wind finds the chimney, and the logs tick.
 */
export function stormLoop(indoors = false) {
  const length = round(STORM * sampleRate)
  // Run past the end and fold the overlap back, so the loop has no seam.
  const overlap = round(1.5 * sampleRate)
  const out = [new Float32Array(length), new Float32Array(length)]
  const noise = random(indoors ? 4099 : 7177)
  const voices = VOICES.map(([hz, bend, q, level, turns, phase]) => ({ hz, bend, q, level, turns, phase, ring: resonator() }))
  const roar = [lowpass(), lowpass()]
  const rumble = [lowpass(), lowpass()]
  const hiss = [lowpass(), lowpass()]
  const walls = [lowpass(), lowpass()]
  const walls2 = [lowpass(), lowpass()]
  const flue = resonator()
  for (let i = -overlap; i < length; i++) {
    const t = i / sampleRate
    const turn = (tau * t) / STORM
    const g = gusts(t)
    const swell = 0.22 + 0.78 * g
    const wide = [noise(), noise()]
    const left = wide[0]
    const right = wide[1]
    let l = 0
    let r = 0
    for (const voice of voices) {
      // Each voice hears the gust a moment apart, and wavers as it goes.
      const own = gusts(t - 0.22 * voice.phase)
      const waver = 1 + 0.045 * sin(turn * 31 + voice.phase) + 0.03 * sin(turn * 53 + 2 * voice.phase)
      const hz = voice.hz * (1 + voice.bend * own) * waver
      const loud = voice.level * own * own * (0.72 + 0.28 * sin(turn * 41 + voice.phase * 2))
      const v = voice.ring(left * 0.7 + right * 0.3, hz, voice.q) * loud * 2.6
      const pan = 0.5 + 0.46 * sin(turn * voice.turns + voice.phase)
      l += v * cos((pan * PI) / 2)
      r += v * sin((pan * PI) / 2)
    }
    const side = 0.5 + 0.3 * sin(turn * 2 + 1)
    const body = [0, 1].map((c) => {
      const deep = rumble[c](wide[c], 120) * 1.5
      const air = roar[c](wide[c], 320 + 900 * g) * 0.62
      const top = wide[c] - hiss[c](wide[c], 3800)
      return (deep + air) * swell * (c ? 0.6 + side * 0.8 : 1.4 - side * 0.8) + top * 0.035 * (0.3 + g * (1 + 0.5 * sin(turn * 97 + c * 2)))
    })
    l += body[0]
    r += body[1]
    if (indoors) {
      const pipe = flue(left, 148 + 46 * g, 30) * g * 0.75
      l = walls2[0](walls[0](l, 420), 620) * 0.95 + pipe
      r = walls2[1](walls[1](r, 420), 620) * 0.95 + pipe
    }
    const level = indoors ? 0.95 : 0.8
    const put = (c, v) => {
      if (i < 0) out[c][length + i] += v * sqrt((i + overlap) / overlap)
      else out[c][i] += v * (i >= length - overlap ? sqrt((length - i) / overlap) : 1)
    }
    put(0, tanh(l * level))
    put(1, tanh(r * level))
  }
  // Timbers settling in the cold.
  if (indoors) {
    for (const [at, pitch, pan] of [[4.1, 620, 0.3], [9.7, 480, 0.75], [10.0, 700, 0.7], [16.6, 540, 0.2], [21.3, 660, 0.55]]) {
      const first = round(at * sampleRate)
      for (let i = 0; i < 0.09 * sampleRate; i++) {
        const t = i / sampleRate
        const v = 0.09 * sin(tau * pitch * t * (1 - t * 2)) * exp(-70 * t) * (1 - exp(-900 * t))
        out[0][first + i] += v * (1 - pan)
        out[1][first + i] += v * pan
      }
    }
  }
  return settle(out, indoors ? 0.5 : 0.72)
}

/** The gust that carries her off: it rises, passes from left to right, and goes. */
export function gustCue() {
  const length = round(3.4 * sampleRate)
  const out = [new Float32Array(length), new Float32Array(length)]
  const noise = random(55)
  const body = lowpass()
  const ring = [resonator(), resonator(), resonator()]
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate
    const swell = t < 0.8 ? (t / 0.8) ** 2 : exp(-(t - 0.8) * 1.5)
    const end = Math.min(1, (length - i) / (0.3 * sampleRate))
    const n = noise()
    let v = body(n, 300 + 2600 * swell) * 1.1
    ring.forEach((r, k) => { v += r(n, (260 + 190 * k) * (0.8 + 1.15 * swell), 24) * (0.8 - 0.2 * k) })
    v *= swell * end
    const pan = Math.min(1, max(0, (t - 0.1) / 2))
    out[0][i] = tanh(v * cos((pan * PI) / 2))
    out[1][i] = tanh(v * sin((pan * PI) / 2))
  }
  return settle(out, 0.8)
}

/** Bring the loudest moment to `peak`. */
function settle(channels, peak) {
  let top = 0
  for (const c of channels) for (const v of c) top = max(top, abs(v))
  for (const c of channels) for (let i = 0; i < c.length; i++) c[i] *= peak / top
  return channels
}
