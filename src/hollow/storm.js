const { sin, PI } = Math
/** The storm repeats after this many seconds, in picture and in sound. */
export const STORM = 24
/** How hard it is blowing, 0..1. The howl in the recording rises with it. */
export function gusts(t) {
  const a = (2 * PI * t) / STORM
  const n = 0.5 + 0.27 * sin(3 * a + 0.4) + 0.2 * sin(5 * a + 2.1) + 0.12 * sin(11 * a + 4) + 0.07 * sin(17 * a + 1)
  const k = Math.min(1, Math.max(0, n))
  return k * k * (3 - 2 * k)
}
