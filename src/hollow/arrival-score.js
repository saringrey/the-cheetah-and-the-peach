import { sampleRate } from './score.js'

// Original music-box cues for the walk up to the cabin. The walk lasts as long
// as the player likes, so its music is a loop; the lights have their own cues.
const { sin, exp, PI } = Math
const beat = 0.5
/** Sixteen bars of three, after which the loop meets itself. */
export const loopLength = 16 * 3 * beat

function studio(length) {
  const samples = new Float32Array(Math.round(length * sampleRate))
  const tau = 2 * PI
  const hz = (note) => 440 * 2 ** ((note - 69) / 12)
  function mix(start, duration, voice) {
    const first = Math.round(start * sampleRate)
    const count = Math.min(Math.round(duration * sampleRate), samples.length - first)
    for (let i = 0; i < count; i++) samples[first + i] += voice(i / sampleRate, i / count)
  }
  const pad = (at, duration, tones, level) => {
    for (const tone of tones) {
      const w = tau * hz(tone)
      mix(at, duration, (t, u) => {
        const p = w * t + 0.06 * sin(24 * t)
        return level * sin(PI * u) ** 1.3 * (sin(p) + 0.42 * sin(1.004 * p) + 0.16 * sin(2 * p))
      })
    }
  }
  const bell = (at, note, gain) => {
    const w = tau * hz(note)
    mix(at, 2.6, (t) => {
      const p = t * w
      const body = sin(p) + 0.24 * sin(p * 1.003) + 0.22 * sin(0.5 * p)
      const strike = 0.28 * sin(2.015 * p) + 0.15 * sin(3.97 * p) + 0.1 * sin(5.2 * p)
      return 0.13 * gain * (1 - exp(-140 * t)) * (body * exp(-2.7 * t) + strike * exp(-11 * t))
    })
  }
  const pluck = (at, note, gain) => {
    const w = tau * hz(note)
    mix(at, 0.6, (t) => 0.12 * gain * (1 - exp(-220 * t)) * exp(-9 * t) * (sin(w * t) + 0.35 * sin(2 * w * t)))
  }
  const whistle = (at, from, to, duration, level) => mix(at, duration, (t, u) => {
    const p = tau * t * (from + 0.5 * (to - from) * u) + 1.23 * sin(36 * PI * t)
    return level * (sin(p) + 0.09 * sin(2 * p)) * sin(PI * u) ** 1.3
  })
  const echo = () => {
    for (const [delay, gain] of [[0.069, 0.14], [0.117, 0.14], [0.256, 0.13], [0.353, 0.1]]) {
      const d = Math.round(delay * sampleRate)
      for (let i = d; i < samples.length; i++) samples[i] += samples[i - d] * gain
    }
    return samples
  }
  return { mix, pad, bell, pluck, whistle, echo }
}

/** The walk itself: G major, unhurried, with room between the notes. */
export function arrivalLoop() {
  const tail = 5
  const { pad, bell, pluck, echo } = studio(loopLength + tail)
  const chords = [[43, 59, 62], [40, 59, 64], [36, 60, 64], [38, 57, 66], [43, 59, 62], [35, 59, 66], [36, 60, 67], [38, 60, 66]]
  for (let bar = 0; bar < 16; bar++) {
    const [bass, a, b] = chords[bar % 8]
    const at = bar * beat * 3
    pluck(at, bass + 12, 0.9)
    pluck(at + beat, a, 0.5); pluck(at + 2 * beat, b, 0.45)
    pad(at, beat * 3 + 1.6, [bass + 12, a, b], 0.013)
  }
  const tune = [
    [0, 74, 0.8], [2, 79, 0.7], [3, 83, 0.75], [5, 81, 0.5], [6, 79, 0.8], [8, 76, 0.6], [9, 78, 0.7], [11, 74, 0.5],
    [12, 71, 0.7], [14, 74, 0.6], [15, 78, 0.8], [17, 81, 0.5], [18, 79, 0.85], [20, 76, 0.5], [21, 74, 0.7],
    [24, 86, 0.6], [26, 83, 0.6], [27, 79, 0.7], [29, 83, 0.45], [30, 88, 0.6], [32, 86, 0.5], [33, 81, 0.65], [35, 78, 0.5],
    [36, 79, 0.8], [38, 83, 0.55], [39, 86, 0.7], [41, 81, 0.5], [42, 84, 0.6], [44, 79, 0.55], [45, 78, 0.65], [47, 76, 0.4],
  ]
  for (const [b, note, gain] of tune) bell(b * beat, note, gain)
  const long = echo()
  // Fold what rings past the end back over the beginning.
  const n = Math.round(loopLength * sampleRate)
  const loop = long.slice(0, n)
  for (let i = n; i < long.length; i++) loop[i - n] += long[i]
  return loop.map((x) => Math.tanh(x * 1.05))
}

function finish(samples) {
  const n = samples.length
  return samples.map((x, i) => Math.tanh(x * 1.1) * Math.min(1, i / 60, (n - 1 - i) / (0.8 * sampleRate)))
}

/** A lantern catching: three bright notes and the robin's answer. */
export function lanternCue() {
  const { bell, whistle, echo } = studio(3.4)
  ;[79, 83, 91].forEach((note, i) => bell(0.01 + i * 0.09, note, 0.75 - i * 0.12))
  whistle(0.42, 2750, 3670, 0.12, 0.035)
  return finish(echo())
}

/** The cabin waking up: lamp, windows, then the string lights. */
export function cabinCue() {
  const { pad, bell, whistle, echo } = studio(8)
  pad(0, 7.6, [43, 50, 59, 62, 67], 0.032)
  ;[67, 71, 74, 79, 83, 86, 91].forEach((note, i) => bell(0.01 + i * 0.13, note, 0.8 - i * 0.05))
  whistle(2.7, 2480, 3690, 0.13, 0.045); whistle(2.96, 3490, 2410, 0.15, 0.04)
  return finish(echo())
}
