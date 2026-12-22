// The cabin stands just behind the start of the trail, facing up it. Walking in
// Hollow begins on its doorstep; the menu looks back at it from the trees.
export const CABIN = { x: 1, z: 11 }
const ease = (v, a, b) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const away = (x, z) => Math.hypot(x - CABIN.x, z - CABIN.z)
/** 1 on the cabin's level pad, falling to 0 where the natural ground resumes. */
export const clearing = (x, z) => 1 - ease(away(x, z), 4.4, 8.4)
/** Keep the pad, and the view of it from the trail, free of scattered props. */
export function inClearing(x, z, kind) {
  const view = z > 0.5 && z < CABIN.z && Math.abs(x - CABIN.x - 0.6) < 4.6
  // One sapling stood right across the lens of the film's first two shots.
  if (kind === 'tree') return away(x, z) < 6.6 || view || Math.hypot(x - 2.2, z + 9.7) < 0.5
  if (kind === 'rock') return away(x, z) < 6 || (view && z > 3)
  // …and nothing growing across the lens in the film's first close-up.
  return away(x, z) < 4.3 || Math.hypot(x - 1.1, z + 10) < 1.5 || Math.hypot(x - 3.7, z + 23.2) < 1.8
}
