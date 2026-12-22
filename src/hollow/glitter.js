import { snowTop } from './powder.js'
import { CABIN } from './clearing.js'

const { sin, cos, exp, max, hypot, PI } = Math
const ease = (v, a, b) => {
  const t = Math.min(1, max(0, (v - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/**
 * Light that answers her: glints in the snow that catch as she passes,
 * crystalline snowdrift sparkles across the cabin yard, motes that wake ahead
 * of her, a glow left in each footstep, and a spiral of sparks at the door.
 * @param at point on the trail at a distance, @param length of the trail
 */
export function glitter(at, length) {
  let seed = 90210
  const random = () => (seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296
  const trailCrystals = Array.from({ length: 260 }, () => {
    const p = at(random() * length)
    const x = p.x + (random() < 0.5 ? -1 : 1) * (0.3 + 3.4 * random() ** 1.4)
    const z = p.z + random() - 0.5
    return {
      x,
      z,
      y: snowTop(x, z) + 0.02,
      phase: random() * 6.3,
      rate: 0.7 + random() * 1.5,
      size: 0.1 + 0.14 * random() ** 2,
      tone: random() < 0.35 ? 1 : 0,
      yard: false,
    }
  })
  // Dense crystalline facets across the foreground snowdrifts facing the menu camera.
  const yardCrystals = Array.from({ length: 180 }, () => {
    const x = CABIN.x + (random() - 0.5) * 13.5
    const z = CABIN.z - 1.5 - random() * 9.8
    const nearCabin = hypot(x - CABIN.x, z - (CABIN.z - 2.6)) < 4.8
    return {
      x,
      z,
      y: snowTop(x, z) + 0.025,
      phase: random() * 6.3,
      rate: 0.9 + random() * 1.85,
      size: 0.11 + 0.17 * random() ** 1.8,
      tone: nearCabin && random() < 0.52 ? 1 : random() < 0.25 ? 2 : 0,
      yard: true,
    }
  })
  const crystals = [...trailCrystals, ...yardCrystals]
  const motes = Array.from({ length: 76 }, (_, i) => {
    const s = (i / 76) * length
    const p = at(s)
    return { s, x: p.x + (random() - 0.5) * 3.8, y: p.y + 0.35 + random() * 1.8, z: p.z, a: random() * 6.3, b: 0.3 + random() * 0.6, size: 0.05 + 0.065 * random() }
  })
  let steps = []

  return {
    clear() {
      steps = []
    },
    step(p) {
      steps.push({ p, born: null })
      if (steps.length > 14) steps.shift()
    },
    draw(spray, camera, time, her, { near, strength, door }) {
      const eye = camera.position
      for (const c of crystals) {
        const reach = hypot(c.x - eye.x, c.z - eye.z)
        if (reach > 16.5) continue
        const close = exp(-((hypot(c.x - her.x, c.z - her.z) / 3.1) ** 2))
        // Each crystal facet catches light selectively with camera parallax and gentle shimmer.
        const facet = sin(c.phase + time * c.rate + (eye.x * 2.4 + eye.z * 1.9))
        const flash = max(0, facet) ** (c.yard ? 11 : 14)
        const base = c.yard ? 0.44 : 0.28
        const k = flash * (base + 0.72 * close * strength)
        const [r, g, b] = c.tone === 1 ? [1, 0.82, 0.48] : c.tone === 2 ? [0.98, 0.99, 1] : [0.76, 0.91, 1]
        spray.put(c.x, c.y, c.z, c.size * (1 + 0.95 * close * strength) * (0.72 + 0.032 * reach), r, g, b, k, 2)
      }
      for (const m of motes) {
        const awake = ease(near + 5.5 - m.s, 0, 2.2) * strength
        if (awake <= 0) continue
        const x = m.x + 0.35 * sin(time * m.b + m.a)
        const y = m.y + 0.22 * sin(time * m.b * 1.4 + m.a * 2)
        const z = m.z + 0.35 * cos(time * m.b * 0.8 + m.a)
        // Right up against the lens they would only be blobs.
        const clear = ease(hypot(x - eye.x, y - eye.y, z - eye.z), 1, 2.8)
        const blink = clear * (0.35 + 0.65 * max(0, sin(time * (0.8 + m.b) + m.a * 3)) ** 2)
        spray.put(x, y, z, m.size * 2.6, 1, 0.66, 0.3, 0.3 * awake * blink, 1)
        spray.put(x, y, z, m.size, 1, 0.88, 0.62, 0.85 * awake * blink, 1)
      }
      for (const s of steps) {
        s.born ??= time
        const age = time - s.born
        const k = exp(-age * 0.9) * ease(age, 0, 0.12)
        spray.put(s.p.x, s.p.y, s.p.z, 0.3 + 0.1 * age, 1, 0.66, 0.36, 0.2 * k, 1)
      }
      if (door >= 0) {
        const rise = ease(door, 0, 2.2)
        for (let i = 0; i < 54; i++) {
          const u = (i / 54 + door * 0.28) % 1
          const a = i * 2.4 + door * 2.6 + u * 4
          const radius = 0.95 - 0.5 * u
          const k = rise * sin(u * PI)
          spray.put(her.x + cos(a) * radius, her.y + 0.1 + 1.9 * u, her.z + sin(a) * radius, i % 3 ? 0.07 : 0.26, 1, 0.8, 0.5, 0.8 * k, i % 3 ? 1 : 2)
        }
      }
    },
  }
}
