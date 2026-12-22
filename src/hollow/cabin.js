import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { surface, uniforms } from './light.js'
import { trailLamp } from './lamps.js'
import { height } from './forest.js'
import { CABIN } from './clearing.js'

const { sin, cos, abs, PI, hypot } = Math
const v = (...p) => new T.Vector3(...p)

// Its own generator, so nothing here disturbs the layout of the forest.
let seed = 90210
const rand = (a = 0, b = 1) => {
  seed = (1664525 * seed + 1013904223) >>> 0
  return a + ((b - a) * seed) / 4294967296
}

const W = 2.35 // half width
const D = 2 // half depth
const WALL = 2.02
const RIDGE = 4.05
const EAVE = 0.48
const R = 0.125 // log radius
const slope = (RIDGE - WALL) / W

/**
 * A small log cabin under deep snow. Built facing +Z, then turned to look up the
 * trail. `set` drives everything that lights up.
 */
export function cabin(scene, { tex, bark, shadow }, base) {
  const root = new T.Group()
  root.name = 'Cabin'
  const floor = height(CABIN.x, CABIN.z)
  root.position.set(CABIN.x, floor, CABIN.z)
  root.rotation.y = PI
  scene.add(root)

  const paint = (r, g, b) => surface('PAINT', null, null, [r, g, b])
  const logs = surface('WOOD', tex.bark, tex['bark-n'], [1.12, 0.8, 0.56])
  const boards = surface('WOOD', tex.bark, tex['bark-n'], [0.78, 0.55, 0.4])
  const drift = surface('DRIFT', null, null)
  const cut = paint(0.66, 0.46, 0.29)
  const dark = paint(0.1, 0.065, 0.05)
  const trim = paint(0.82, 0.72, 0.6)
  const coral = paint(0.72, 0.27, 0.2)
  const stones = [paint(0.36, 0.36, 0.38), paint(0.45, 0.43, 0.42), paint(0.28, 0.29, 0.32)]
  const pine = paint(0.1, 0.24, 0.14)
  const berry = paint(0.78, 0.1, 0.08)
  const coal = surface('METAL', null, null, [0.03, 0.03, 0.04])
  const carrot = paint(0.95, 0.42, 0.1)
  const peach = paint(1.15, 0.6, 0.38)
  const leaf = paint(0.3, 0.45, 0.2)
  const brass = surface('METAL', null, null, [0.6, 0.42, 0.18])
  const ice = surface('METAL', null, null, [0.62, 0.78, 0.9])

  const parts = new Map()
  const doorParts = new Map()
  function addTo(target, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    geo.rotateX(rx).rotateY(ry).rotateZ(rz).translate(x, y, z)
    if (!target.has(mat)) target.set(mat, [])
    const flat = geo.index ? geo.toNonIndexed() : geo
    for (const name of Object.keys(flat.attributes)) {
      if (!['position', 'normal', 'uv'].includes(name)) flat.deleteAttribute(name)
    }
    target.get(mat).push(flat)
  }
  const add = (geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) =>
    addTo(parts, geo, mat, x, y, z, rx, ry, rz)
  const box = (mat, x, y, z, w, h, d, rx, ry, rz, r = 0.02) =>
    add(new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.1, h / 2.1, d / 2.1)), mat, x, y, z, rx, ry, rz)
  const doorBox = (mat, x, y, z, w, h, d, rx = 0, ry = 0, rz = 0, r = 0.02) =>
    addTo(doorParts, new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.1, h / 2.1, d / 2.1)), mat, x, y, z, rx, ry, rz)
  const ball = (mat, x, y, z, w, h = w, d = w) => add(new T.SphereGeometry(1, 24, 16).scale(w, h, d), mat, x, y, z)
  const doorBall = (mat, x, y, z, w, h = w, d = w) => addTo(doorParts, new T.SphereGeometry(1, 20, 14).scale(w, h, d), mat, x, y, z)

  /** One log between two points, with pale sawn ends. */
  function log(a, b, r = R, mat = logs) {
    const length = a.distanceTo(b)
    const geo = new T.CylinderGeometry(r * rand(0.95, 1.04), r * rand(0.95, 1.04), length, 14, 4, true)
    const { uv, position } = geo.attributes
    const shift = rand()
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) + shift, (position.getY(i) + shift * 9) * 0.54)
      position.setX(i, position.getX(i) * (1 + 0.035 * sin(position.getY(i) * 4 + shift * 20)))
    }
    const q = new T.Quaternion().setFromUnitVectors(v(0, 1, 0), b.clone().sub(a).normalize())
    const mid = a.clone().lerp(b, 0.5)
    geo.applyQuaternion(q)
    add(geo, mat, mid.x, mid.y, mid.z)
    for (const s of [-1, 1]) {
      const cap = new T.CircleGeometry(r * 0.97, 14).rotateX((-s * PI) / 2).translate(0, (s * length) / 2, 0)
      add(cap.applyQuaternion(q), cut, mid.x, mid.y, mid.z)
    }
  }

  // ── walls ────────────────────────────────────────────────────────────────
  // Openings in the front wall: [centre, half width, bottom, top].
  const door = [0.98, 0.43, 0.1, 1.72]
  const window0 = [-0.98, 0.66, 0.62, 1.66]
  const rows = Math.round(WALL / (R * 1.86))
  for (let i = 0; i < rows; i++) {
    const y = 0.14 + i * R * 1.86
    const over = 0.26 + rand(-0.03, 0.05)
    for (const s of [-1, 1]) log(v(s * W, y + R * 0.9, -D - over), v(s * W, y + R * 0.9, D + over))
    log(v(-W - over, y, -D), v(W + over, y, -D))
    let from = -W - over
    for (const [x, half, low, high] of [window0, door]) {
      if (y < low - R * 0.6 || y > high + R * 0.6) continue
      log(v(from, y, D), v(x - half, y, D))
      from = x + half
    }
    log(v(from, y, D), v(W + over, y, D))
  }
  for (let y = 0.14 + rows * R * 1.86; y < RIDGE - 0.28; y += R * 1.86) {
    const half = (RIDGE + 0.06 - y) / slope
    for (const s of [-1, 1]) log(v(-half, y, s * D), v(half, y, s * D))
  }
  // Hollow the interior dark shell behind the doorway so the door swings inward
  // cleanly and reveals a warm candlelit interior vestibule instead of a black box.
  box(dark, -0.96, WALL / 2, 0, 2.68, WALL, D * 2 - 0.2)
  box(dark, 1.94, WALL / 2, 0, 0.72, WALL, D * 2 - 0.2)
  box(dark, door[0], WALL / 2, -0.82, 1.24, WALL, 2.3)
  box(dark, door[0], 1.88, 1.15, 1.24, 0.3, 1.65)
  // Interior entryway timber alcove (visible once the door swings inward)
  box(boards, door[0], 0.06, 1.18, 1.2, 0.08, 1.72)
  box(boards, 0.4, 0.92, 1.18, 0.06, 1.72, 1.7)
  box(boards, 1.56, 0.92, 1.18, 0.06, 1.72, 1.7)
  box(boards, door[0], 1.72, 1.18, 1.2, 0.06, 1.7)
  // Small interior candle stand & wax candles tucked inside the foyer
  box(cut, 0.62, 0.42, 0.72, 0.26, 0.84, 0.26)
  box(trim, 0.6, 0.94, 0.72, 0.055, 0.2, 0.055)
  box(trim, 0.67, 0.9, 0.74, 0.045, 0.12, 0.045)
  box(cut, 1.32, 0.36, 0.76, 0.24, 0.72, 0.24)
  box(trim, 1.32, 0.8, 0.76, 0.055, 0.16, 0.055)
  // Purlins poking out beneath the roof.
  for (const [x, y] of [[0, RIDGE - 0.16], [-W * 0.55, RIDGE - 0.16 - W * 0.55 * slope], [W * 0.55, RIDGE - 0.16 - W * 0.55 * slope], [-W, WALL + 0.03], [W, WALL + 0.03]]) {
    log(v(x, y, -D - 0.5), v(x, y, D + 0.62), 0.1)
  }

  // ── roof and its snow ────────────────────────────────────────────────────
  const reach = W + EAVE
  const deep = D + 0.66
  const roofY = (x) => RIDGE - Math.sqrt(x * x + 0.002) * slope + 0.04
  const pitch = Math.atan(slope)
  const run = hypot(reach, reach * slope)
  for (const s of [-1, 1]) {
    box(boards, (s * reach) / 2, roofY(reach / 2) + 0.02, 0, run, 0.07, deep * 2, 0, 0, -s * pitch)
    // Carved gable boards.
    for (const f of [-1, 1]) box(trim, (s * reach) / 2, roofY(reach / 2) - 0.035, f * (deep + 0.02), run + 0.04, 0.15, 0.05, 0, 0, -s * pitch)
  }
  {
    const nx = 72
    const nz = 44
    const geo = new T.PlaneGeometry(1, 1, nx, nz)
    const { position } = geo.attributes
    for (let i = 0; i < position.count; i++) {
      const a = position.getX(i) * 2
      const b = position.getY(i) * 2
      const x = a * (reach + 0.1)
      const z = b * (deep + 0.09)
      // Pillowy edges: the blanket curls down over the eaves.
      const edge = Math.pow(Math.max(0, 1 - Math.pow(abs(a), 9)), 0.5) * Math.pow(Math.max(0, 1 - Math.pow(abs(b), 14)), 0.5)
      const lumps = 0.028 * sin(x * 2.7 + z * 1.4) + 0.022 * sin(z * 3.3 - x * 1.3) + 0.012 * sin(x * 7 + z * 5)
      const soft = RIDGE + 0.1 - Math.sqrt(x * x + 0.07) * slope
      const sag = 0.05 * Math.pow(abs(a), 6) * (1 + sin(z * 2.1 + a * 3))
      position.setXYZ(i, x, soft - 0.03 - sag + edge * (0.31 + lumps), z)
    }
    geo.computeVertexNormals()
    add(geo, drift)
  }
  // Where the blanket ends it bulges over the gable, thick as a duvet.
  for (const f of [-1, 1]) {
    const line = []
    for (let i = -12; i <= 12; i++) {
      const x = (i / 12) * (reach + 0.07)
      line.push(v(x, RIDGE + 0.15 - Math.sqrt(x * x + 0.09) * slope + 0.018 * sin(i * 1.9 + f), f * (deep + 0.03)))
    }
    const curve = new T.CatmullRomCurve3(line)
    const roll = new T.TubeGeometry(curve, 130, 1, 14, false)
    const { position } = roll.attributes
    const c = v()
    for (let i = 0; i < position.count; i++) {
      const u = Math.floor(i / 15) / 130
      curve.getPointAt(u, c)
      const r = (0.15 + 0.022 * sin(u * 31) + 0.014 * sin(u * 67 + f)) * Math.sqrt(1 - Math.pow(abs(u * 2 - 1), 24)) + 0.001
      position.setXYZ(i, c.x + (position.getX(i) - c.x) * r, c.y + (position.getY(i) - c.y) * r, c.z + (position.getZ(i) - c.z) * r * 0.85)
    }
    roll.computeVertexNormals()
    add(roll, drift)
  }
  // Icicles of uneven length along both eaves and the front gable.
  const icicleTips = []
  for (let z = -deep + 0.1; z < deep; z += rand(0.09, 0.2)) {
    for (const s of [-1, 1]) {
      const l = rand(0.07, 0.32) * (0.6 + 0.4 * sin(z * 5))
      add(new T.ConeGeometry(rand(0.011, 0.022), l, 7), ice, s * (reach + 0.04), roofY(reach) - 0.07 - l / 2, z, PI)
    }
  }
  for (let x = -reach + 0.2; x < reach; x += rand(0.1, 0.24)) {
    const l = rand(0.05, 0.2)
    add(new T.ConeGeometry(rand(0.009, 0.017), l, 7), ice, x, roofY(x) - 0.12 - l / 2, deep + 0.045, PI)
    if (icicleTips.length < 18 && rand() < 0.42) {
      icicleTips.push({ local: v(x, roofY(x) - 0.12 - l, deep + 0.06), phase: rand(0, 6.28) })
    }
  }

  // ── chimney ──────────────────────────────────────────────────────────────
  const stack = v(-1.28, 0, -0.55)
  for (let y = 2.55, k = 0; y < 4.5; y += 0.19, k++) {
    for (let i = 0; i < 3; i++) {
      for (const s of [-1, 1]) {
        const at = (i - 1) * 0.2 + (k % 2 ? 0.05 : -0.05)
        box(stones[(i + k + (s > 0 ? 1 : 0)) % 3], stack.x + at, y, stack.z + s * 0.2, 0.21, 0.185, 0.2, 0, rand(-0.05, 0.05), 0, 0.045)
        box(stones[(i * 2 + k) % 3], stack.x + s * 0.23, y, stack.z + at * 0.8, 0.17, 0.185, 0.2, 0, rand(-0.05, 0.05), 0, 0.045)
      }
    }
  }
  box(stones[1], stack.x, 4.52, stack.z, 0.74, 0.1, 0.7, 0, 0, 0, 0.03)
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * PI * 2
    ball(drift, stack.x + cos(a) * 0.28, 4.6, stack.z + sin(a) * 0.26, 0.14, 0.085, 0.13)
  }
  const chimney = root.localToWorld(v(stack.x, 4.62, stack.z))

  // ── door: articulated hinged leaf, coral planks, heart light & wreath ────
  const front = D + 0.06
  const hingeX = door[0] - 0.4
  const hingeY = 0.11
  const doorPivot = new T.Group()
  doorPivot.name = 'CabinDoorPivot'
  doorPivot.position.set(hingeX, hingeY, front)
  root.add(doorPivot)

  // Solid backing panel behind the planks so no gap ever shows through the door
  doorBox(boards, 0.4, 0.76, -0.015, 0.79, 1.52, 0.036, 0, 0, 0, 0.008)
  for (let i = 0; i < 5; i++) doorBox(coral, 0.084 + i * 0.158, 0.75, 0.01, 0.152, 1.5, 0.05, 0, 0, 0, 0.016)
  for (const s of [-1, 1]) box(trim, door[0] + s * 0.45, 0.9, front + 0.03, 0.1, 1.68, 0.14)
  box(trim, door[0], 1.74, front + 0.03, 1.08, 0.12, 0.16)
  ball(drift, door[0], 1.81, front + 0.05, 0.55, 0.075, 0.12)
  for (const y of [0.36, 1.12]) {
    doorBox(dark, 0.28, y - hingeY, 0.045, 0.52, 0.045, 0.02)
    doorBox(dark, 0.34, y - hingeY, -0.035, 0.62, 0.05, 0.018)
  }
  doorBall(brass, 0.69, 0.82 - hingeY, 0.075, 0.034)
  doorBall(brass, 0.69, 0.82 - hingeY, -0.055, 0.032)
  const heart = new T.Shape()
  heart.moveTo(0, -0.1)
  heart.bezierCurveTo(-0.2, 0.03, -0.12, 0.17, 0, 0.075)
  heart.bezierCurveTo(0.12, 0.17, 0.2, 0.03, 0, -0.1)
  const wreath = v(0.4, 1.02 - hingeY, 0.085)
  for (let i = 0; i < 150; i++) {
    const a = rand(0, PI * 2)
    const b = rand(0, PI * 2)
    const r = 0.17 + 0.036 * cos(b)
    addTo(doorParts, new T.ConeGeometry(0.012, 0.085, 4), i % 4 ? pine : leaf, wreath.x + cos(a) * r, wreath.y + sin(a) * r, wreath.z + 0.025 * sin(b), rand(-0.9, 0.9), 0, a + rand(-0.7, 0.7))
  }
  for (let i = 0; i < 11; i++) doorBall(berry, wreath.x + cos(i * 2.1) * 0.172, wreath.y + sin(i * 2.1) * 0.172, wreath.z + 0.042, 0.0165)
  for (const s of [-1, 1]) {
    doorBall(berry, wreath.x + s * 0.045, wreath.y - 0.175, wreath.z + 0.05, 0.046, 0.027, 0.016)
    doorBox(berry, wreath.x + s * 0.026, wreath.y - 0.24, wreath.z + 0.045, 0.026, 0.11, 0.01, 0, 0, s * 0.25)
  }

  // ── windows ──────────────────────────────────────────────────────────────
  const panes = []
  function pane(geo, x, y, z, map, parent = root) {
    const material = new T.MeshBasicMaterial({ map, toneMapped: false })
    const mesh = new T.Mesh(geo, material)
    mesh.position.set(x, y, z)
    parent.add(mesh)
    const p = { material, lit: 1 }
    panes.push(p)
    return p
  }
  const foyerMat = new T.MeshBasicMaterial({ map: foyerGlowMap(), toneMapped: false })
  const foyerBackdrop = new T.Mesh(new T.PlaneGeometry(1.14, 1.64), foyerMat)
  foyerBackdrop.position.set(door[0], 0.92, 0.42)
  root.add(foyerBackdrop)
  const foyerFlames = [
    [0.6, 1.07, 0.72, 0.06],
    [0.67, 0.99, 0.74, 0.048],
    [1.32, 0.91, 0.76, 0.055],
  ].map(([fx, fy, fz, fs]) => {
    const fm = new T.Mesh(new T.PlaneGeometry(fs, fs * 1.45), new T.MeshBasicMaterial({ map: glowMap(0.1), toneMapped: false }))
    fm.position.set(fx, fy, fz)
    root.add(fm)
    return fm
  })
  const [wx, half, low, high] = window0
  const wy = (low + high) / 2
  const couple = coupleAtTheWindow(`${base}../memories/menu-silhouette.png`)
  // On the way home there is nobody in yet.
  const empty = coupleAtTheWindow(null)
  const window1 = pane(new T.PlaneGeometry(half * 2, high - low), wx, wy, front - 0.02, couple)
  for (const s of [-1, 1]) {
    box(trim, wx + s * half, wy, front + 0.03, 0.09, high - low + 0.12, 0.13)
    // Shutters, folded back.
    for (let i = 0; i < 3; i++) box(coral, wx + s * (half + 0.13 + i * 0.1), wy, front + 0.07, 0.094, high - low + 0.02, 0.035, 0, 0, 0, 0.012)
    for (const y of [-0.3, 0.3]) box(coral, wx + s * (half + 0.23), wy + y, front + 0.095, 0.29, 0.05, 0.025, 0, 0, 0, 0.01)
  }
  box(trim, wx, high + 0.04, front + 0.03, half * 2 + 0.2, 0.09, 0.15)
  box(trim, wx, low - 0.04, front + 0.07, half * 2 + 0.28, 0.08, 0.25)
  box(trim, wx, wy, front + 0.015, 0.032, high - low, 0.035)
  box(trim, wx, wy + 0.12, front + 0.015, half * 2, 0.032, 0.035)
  ball(drift, wx, low + 0.015, front + 0.1, half + 0.1, 0.065, 0.11)
  ball(drift, wx, high + 0.095, front + 0.05, half + 0.1, 0.06, 0.1)
  // Round loft light, and the heart in the door.
  pane(new T.CircleGeometry(0.27, 40), 0, 2.78, front + 0.075, glowMap())
  add(new T.TorusGeometry(0.285, 0.042, 10, 40), trim, 0, 2.78, front + 0.1)
  box(trim, 0, 2.78, front + 0.1, 0.03, 0.54, 0.03)
  box(trim, 0, 2.78, front + 0.1, 0.54, 0.03, 0.03)
  ball(drift, 0, 2.535, front + 0.14, 0.23, 0.05, 0.07)
  pane(heartLight(heart), door[0] - hingeX, 1.42 - hingeY, 0.04, glowMap(0.5), doorPivot)

  // ── doorstep, drifts and a woodpile ──────────────────────────────────────
  box(boards, door[0], 0.035, D + 0.42, 1.5, 0.13, 0.72)
  ball(drift, door[0] - 0.86, 0.02, D + 0.4, 0.3, 0.2, 0.46)
  ball(drift, door[0] + 0.88, 0.02, D + 0.42, 0.28, 0.17, 0.44)
  for (let i = 0; i < 46; i++) {
    const side = i % 4
    const t = rand(-1, 1)
    const x = side < 2 ? t * (W + 0.2) : (side === 2 ? -1 : 1) * (W + 0.18)
    const z = side < 2 ? (side ? -1 : 1) * (D + 0.14) : t * (D + 0.2)
    if (side === 0 && abs(x - door[0]) < 0.75) continue
    ball(drift, x, -0.03, z, rand(0.35, 0.6), rand(0.14, 0.31), rand(0.28, 0.46))
  }
  for (let k = 0; k < 4; k++) {
    for (let i = 0; i < 6 - k; i++) {
      const x = W + 0.5 + (i + k / 2) * 0.185 - 0.1
      log(v(x, 0.1 + k * 0.16, D - 0.75), v(x, 0.1 + k * 0.16, D - 0.08), 0.09)
    }
  }
  ball(drift, W + 0.8, 0.72, D - 0.4, 0.35, 0.075, 0.36)

  // ── snowman ──────────────────────────────────────────────────────────────
  const man = v(-3, 0, D + 1.45)
  man.y = height(CABIN.x - man.x, CABIN.z - man.z) - floor
  ball(drift, man.x, man.y + 0.3, man.z, 0.42, 0.37, 0.41)
  ball(drift, man.x, man.y + 0.82, man.z, 0.3, 0.28, 0.29)
  ball(drift, man.x, man.y + 1.21, man.z, 0.215, 0.205, 0.21)
  add(new T.ConeGeometry(0.03, 0.2, 12), carrot, man.x + 0.03, man.y + 1.2, man.z + 0.28, PI / 2 + 0.06, 0.12)
  for (const s of [-1, 1]) {
    ball(coal, man.x + s * 0.075, man.y + 1.265, man.z + 0.187, 0.023)
    log(v(man.x + s * 0.24, man.y + 0.88, man.z), v(man.x + s * 0.6, man.y + 1.12 + s * 0.05, man.z + 0.1), 0.016, boards)
    log(v(man.x + s * 0.5, man.y + 1.05, man.z + 0.07), v(man.x + s * 0.56, man.y + 1.21, man.z + 0.12), 0.011, boards)
  }
  for (let i = -2; i <= 2; i++) ball(coal, man.x + i * 0.04, man.y + 1.105 + i * i * 0.0085, man.z + 0.196 - i * i * 0.005, 0.0125)
  for (let i = 0; i < 3; i++) ball(coal, man.x, man.y + 0.68 + i * 0.12, man.z + 0.272 + (i === 1 ? 0.015 : 0), 0.021)
  add(new T.TorusGeometry(0.185, 0.05, 10, 30).scale(1, 1, 0.9).rotateX(PI / 2), coral, man.x, man.y + 1.045, man.z)
  box(coral, man.x + 0.11, man.y + 0.85, man.z + 0.25, 0.1, 0.34, 0.035, -0.12, 0.2, 0.1, 0.015)
  // Knitted hat, whose bobble is the robin's perch.
  add(new T.SphereGeometry(0.2, 24, 12, 0, PI * 2, 0, PI / 2).scale(1, 0.92, 1), coral, man.x, man.y + 1.32, man.z)
  add(new T.TorusGeometry(0.192, 0.034, 10, 30).rotateX(PI / 2), trim, man.x, man.y + 1.325, man.z)
  ball(trim, man.x, man.y + 1.53, man.z, 0.058)
  const perch = root.localToWorld(v(man.x, man.y + 1.585, man.z))

  // ── the peach on the doorstep ────────────────────────────────────────────
  const fruit = new T.SphereGeometry(0.125, 36, 26)
  {
    const { position } = fruit.attributes
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i)
      const y = position.getY(i)
      const z = position.getZ(i)
      const cleft = 1 - 0.13 * Math.exp(-((x / 0.022) ** 2)) * T.MathUtils.smoothstep(z, -0.02, 0.06)
      const dimple = 1 - 0.28 * Math.exp(-(x * x + z * z) / 0.0011) * Number(y > 0)
      position.setXYZ(i, x * cleft, y * 0.93 * dimple, z * cleft)
    }
    fruit.computeVertexNormals()
  }
  const peachAt = v(door[0] + 0.46, 0.215, D + 0.6)
  add(fruit, peach, peachAt.x, peachAt.y, peachAt.z, 0, 0.35)
  log(v(peachAt.x, peachAt.y + 0.09, peachAt.z), v(peachAt.x + 0.015, peachAt.y + 0.155, peachAt.z), 0.008, boards)
  ball(leaf, peachAt.x + 0.062, peachAt.y + 0.145, peachAt.z + 0.01, 0.06, 0.009, 0.026)

  // ── porch lantern: one of the trail's own, beside the door ────────────────
  const lamp = trailLamp(bark)
  const post = v(2.28, 0, D + 1.12)
  lamp.position.set(post.x, height(CABIN.x - post.x, CABIN.z - post.z) - floor, post.z)
  lamp.scale.setScalar(0.86)
  root.add(lamp)
  root.updateMatrixWorld(true)
  uniforms.lamps.value[4].copy(lamp.localToWorld(v(0, 1.7, 0)))
  uniforms.lamps.value[5].copy(root.localToWorld(v(wx, 1.02, D + 0.72)))
  uniforms.lamps.value[6].copy(root.localToWorld(v(door[0] - 0.1, 1.45, D + 0.6)))

  // ── little Christmas tree, snow & ornaments on its branches ──────────────
  const fir = v(3.5, 0, D + 0.55)
  const firY = height(CABIN.x - fir.x, CABIN.z - fir.z) - floor
  const needles = []
  const powder = []
  const baubleGold = surface('METAL', null, null, [0.95, 0.72, 0.24])
  const baubleRed = surface('METAL', null, null, [0.88, 0.14, 0.14])
  for (let k = 0; k < 7; k++) {
    const y = 0.42 + k * 0.33
    const r = 0.94 * (1 - k / 7.6)
    const n = Math.round(13 - k * 1.2)
    for (let i = 0; i < n; i++) {
      const a = (i / n) * PI * 2 + k * 0.7
      const bough = new T.ConeGeometry(0.13 * (1 - k * 0.07), r, 7).scale(1, 1, 0.42)
      bough.translate(0, r / 2, 0).rotateX(PI / 2 + 0.36).rotateY(a).translate(fir.x, firY + y + 0.2, fir.z)
      needles.push(bough.toNonIndexed())
      const cap = new T.SphereGeometry(1, 10, 8).scale(0.085 * (1 - k * 0.06), 0.032, r * 0.4)
      cap.translate(0, 0.062, r * 0.5).rotateX(0.36).rotateY(a).translate(fir.x, firY + y + 0.2, fir.z)
      powder.push(cap.toNonIndexed())
      if ((i + k) % 3 === 0 && k < 6) {
        const br = r * 0.78
        ball((i + k) % 2 ? baubleRed : baubleGold, fir.x + sin(a) * br, firY + y - 0.03, fir.z + cos(a) * br, 0.042)
      }
    }
  }
  // Wrapped Christmas presents under the tree, and a candy-cane stripe post by the steps.
  box(berry, fir.x - 0.44, firY + 0.16, fir.z + 0.42, 0.3, 0.26, 0.28, 0, 0.28, 0, 0.02)
  box(baubleGold, fir.x - 0.44, firY + 0.165, fir.z + 0.42, 0.31, 0.27, 0.055, 0, 0.28, 0, 0.01)
  box(baubleGold, fir.x - 0.44, firY + 0.165, fir.z + 0.42, 0.055, 0.27, 0.29, 0, 0.28, 0, 0.01)
  box(pine, fir.x + 0.36, firY + 0.13, fir.z + 0.5, 0.24, 0.2, 0.24, 0, -0.35, 0, 0.02)
  box(berry, fir.x + 0.36, firY + 0.135, fir.z + 0.5, 0.25, 0.21, 0.045, 0, -0.35, 0, 0.01)
  for (const [mat, list] of parts) root.add(new T.Mesh(mergeGeometries(list), mat))
  for (const [mat, list] of doorParts) doorPivot.add(new T.Mesh(mergeGeometries(list), mat))
  root.add(new T.Mesh(mergeGeometries(needles), pine), new T.Mesh(mergeGeometries(powder), drift))

  // ── Christmas string lights ──────────────────────────────────────────────
  const bulbs = []
  const glass = [
    [1, 0.76, 0.34],   // warm candle gold
    [1, 0.22, 0.2],    // holly red
    [0.26, 0.92, 0.46], // Christmas pine green
    [1, 0.88, 0.72],   // frost white-gold
    [1, 0.42, 0.28],   // hearth ember
  ]
  const hang = (a, b, n, sag, from) => {
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n
      const p = a.clone().lerp(b, t)
      p.y -= sag * 4 * t * (1 - t) + 0.02 * abs(sin(i * 2.3))
      bulbs.push({ p, at: from + t, tint: glass[bulbs.length % glass.length], phase: rand(0, 6) })
    }
  }
  const gable = deep + 0.07
  for (const s of [-1, 1]) {
    const knots = [0, 0.34, 0.67, 1].map((t) => v(s * reach * t, roofY(reach * t) - 0.16, gable))
    for (let i = 0; i < 3; i++) hang(knots[i], knots[i + 1], 9, 0.055, i)
  }
  // Festive swag over the window and front door lintel.
  hang(v(-W + 0.15, WALL - 0.14, front + 0.12), v(0.1, WALL - 0.14, front + 0.12), 10, 0.08, 1.2)
  hang(v(0.1, WALL - 0.14, front + 0.12), v(W - 0.15, WALL - 0.14, front + 0.12), 10, 0.08, 1.8)
  for (let i = 0; i < 62; i++) {
    const t = i / 61
    const a = t * PI * 11
    const r = 0.92 * (1 - t) + 0.05
    bulbs.push({ p: v(fir.x + cos(a) * r, firY + 0.42 + t * 2.12, fir.z + sin(a) * r), at: 0.5 + t * 2.4, tint: glass[i % glass.length], phase: rand(0, 6) })
  }
  const star = { p: v(fir.x, firY + 2.85, fir.z), at: 3.1, tint: [1, 0.86, 0.46], phase: 0, star: true }
  bulbs.push(star)
  const beads = new T.InstancedMesh(new T.SphereGeometry(0.021, 10, 8), new T.MeshBasicMaterial({ toneMapped: false }), bulbs.length)
  const matrix = new T.Matrix4()
  bulbs.forEach((bulb, i) => {
    beads.setMatrixAt(i, matrix.makeScale(...(bulb.star ? [3.1, 3.1, 1.6] : [1, 1.25, 1])).setPosition(bulb.p))
    beads.setColorAt(i, new T.Color(1, 1, 1))
    bulb.world = root.localToWorld(bulb.p.clone())
  })
  beads.frustumCulled = false
  root.add(beads)

  // World-space icicle tips & soft hearth-light snowdrift bounce pools.
  icicleTips.forEach((tip) => { tip.world = root.localToWorld(tip.local.clone()) })
  const bouncePools = [
    // Golden hearth spill across the snowdrifts directly beneath the lit cabin window.
    { p: root.localToWorld(v(wx, 0.16, D + 0.72)), r: 1.55, tint: [1, 0.72, 0.34], gain: 0.23, win: 0 },
    { p: root.localToWorld(v(wx - 0.72, 0.12, D + 1.45)), r: 1.35, tint: [1, 0.66, 0.28], gain: 0.18, win: 0 },
    { p: root.localToWorld(v(wx + 0.55, 0.14, D + 1.55)), r: 1.25, tint: [1, 0.68, 0.32], gain: 0.16, win: 0 },
    // Warm porch & heart-door bounce on the front steps and flanking snowdrifts.
    { p: root.localToWorld(v(door[0], 0.18, D + 0.95)), r: 1.4, tint: [1, 0.74, 0.38], gain: 0.2, win: 2 },
    { p: root.localToWorld(v(door[0] + 0.85, 0.16, D + 1.35)), r: 1.15, tint: [1, 0.7, 0.34], gain: 0.14, win: 2 },
    // Festive warm gold & holly bounce pooling on the snow beneath the Christmas tree.
    { p: root.localToWorld(v(fir.x - 0.25, firY + 0.18, fir.z + 0.58)), r: 1.35, tint: [1, 0.78, 0.36], gain: 0.19, win: -1 },
    { p: root.localToWorld(v(fir.x + 0.35, firY + 0.16, fir.z + 0.45)), r: 1.1, tint: [0.95, 0.42, 0.26], gain: 0.13, win: -1 },
  ]

  // ── ground shading and collision ─────────────────────────────────────────
  for (let x = -W; x <= W; x += 0.8) for (let z = -D; z <= D; z += 0.8) shadow(CABIN.x - x, CABIN.z - z, 1.05, 0.9)
  for (const p of [man, post, fir]) shadow(CABIN.x - p.x, CABIN.z - p.z, p === fir ? 1.5 : 0.8, 0.8)
  const blockers = []
  const solid = (x, z, r, top) => blockers.push({ x: CABIN.x - x, z: CABIN.z - z, r, top: floor + top })
  for (let x = -W; x <= W; x += 0.55) for (const s of [-1, 1]) solid(x, s * (D - 0.35), 0.62, 4)
  for (let z = -D; z <= D; z += 0.55) for (const s of [-1, 1]) solid(s * (W - 0.3), z, 0.62, 4)
  solid(man.x, man.z, 0.5, 1.4)
  solid(post.x + 0.48, post.z, 0.3, 2.4)
  solid(fir.x, fir.z, 0.75, 2.6)
  solid(W + 0.8, D - 0.4, 0.6, 0.8)

  const color = new T.Color()
  const doorstepGlow = root.localToWorld(v(door[0], 0.28, D + 0.35))
  const thresholdSpill = root.localToWorld(v(door[0], 0.42, D + 0.08))
  const porchStepSpill = root.localToWorld(v(door[0] + 0.06, 0.2, D + 0.78))
  const flameWorlds = foyerFlames.map((fm) => root.localToWorld(fm.position.clone()))
  /**
   * @param time seconds
   * @param windows 0..1 for the window, loft and door
   * @param strings seconds since the string lights were switched on
   * @param doorOpen 0..1 how far the hinged front door has swung inward
   */
  function set(time, windows, strings, sparks, doorOpen = 0) {
    const open = T.MathUtils.smootherstep(doorOpen, 0, 1)
    doorPivot.rotation.y = open * 1.48
    const candleFlicker = 0.94 + 0.06 * sin(time * 8.3) + 0.04 * sin(time * 15.1)
    foyerMat.color.setScalar((0.18 + 1.25 * open) * candleFlicker)
    foyerFlames.forEach((fm, idx) => {
      fm.visible = open > 0.01
      const s = 0.92 + 0.14 * sin(time * 9.5 + idx * 1.9)
      fm.scale.set(s, s * (1 + 0.1 * sin(time * 14 + idx)), 1)
      if (open > 0.02) {
        const fw = flameWorlds[idx]
        sparks.put(fw.x, fw.y, fw.z, 0.36 * open * s, 1, 0.84, 0.46, 0.62 * open * candleFlicker, 2)
      }
    })
    if (open > 0.02) {
      sparks.put(doorstepGlow.x, doorstepGlow.y, doorstepGlow.z, 1.5 * open, 1, 0.74, 0.36, 0.44 * open * candleFlicker, 1)
      sparks.put(thresholdSpill.x, thresholdSpill.y, thresholdSpill.z, 1.2 * open, 1, 0.8, 0.44, 0.38 * open * candleFlicker, 1)
      sparks.put(porchStepSpill.x, porchStepSpill.y, porchStepSpill.z, 1.7 * open, 1, 0.68, 0.32, 0.24 * open * candleFlicker, 1)
    }
    const hearthPulse = 0.94 + 0.06 * sin(time * 3.1) * sin(time * 1.7 + 0.4)
    panes.forEach((p, i) => {
      const on = windows[i] ?? 1
      const fire = 0.95 + 0.05 * sin(time * 3.1 + i) * sin(time * 1.7)
      p.material.color.setRGB(lerpDark(on, 0.1) * fire, lerpDark(on, 0.12) * fire, lerpDark(on, 0.2) * fire)
    })
    // Crisp golden hearth-light bounce pools warming the foreground snowdrifts.
    for (let i = 0; i < bouncePools.length; i++) {
      const pool = bouncePools[i]
      const on = pool.win < 0 ? T.MathUtils.smoothstep(strings - 0.8, 0, 0.9) : (windows[pool.win] ?? 1)
      if (on <= 0.01) continue
      const breathe = hearthPulse * (0.94 + 0.06 * sin(time * 2.1 + i * 1.7))
      const [r, g, b] = pool.tint
      sparks.put(pool.p.x, pool.p.y, pool.p.z, pool.r, r, g, b, pool.gain * on * breathe, 1)
    }
    for (let i = 0; i < bulbs.length; i++) {
      const bulb = bulbs[i]
      const on = T.MathUtils.smoothstep(strings - bulb.at * 0.42, 0, 0.16)
      const wave = 0.72 + 0.28 * sin(time * 1.85 + bulb.phase) * sin(time * 0.78 + bulb.phase * 2.1)
      const peak = Math.pow(Math.max(0, sin(time * 2.35 + bulb.phase * 1.7)), 8)
      const twinkle = on * (wave + 0.38 * peak)
      const [r, g, b] = bulb.tint
      beads.setColorAt(i, color.setRGB(0.1 + 1.65 * r * twinkle, 0.1 + 1.55 * g * twinkle, 0.1 + 1.38 * b * twinkle))
      const { x, y, z } = bulb.world
      sparks.put(x, y, z, bulb.star ? 0.56 : 0.17, r, g * 0.84, b * 0.74, (bulb.star ? 0.58 : 0.46) * twinkle, 1)
      if (bulb.star) {
        const starPulse = 0.72 + 0.36 * sin(time * 2.9)
        sparks.put(x, y, z, 0.78 * starPulse, 1, 0.92, 0.64, 0.78 * on, 2)
      } else if (peak > 0.45 && on > 0.5) {
        sparks.put(x, y, z, 0.24 * peak, Math.min(1, r + 0.2), Math.min(1, g + 0.18), Math.min(1, b + 0.16), 0.62 * peak * on, 2)
      }
    }
    // Delicate crystalline frost glints along the cabin's front icicles.
    const icicleLit = Math.max(windows[0] ?? 0, T.MathUtils.smoothstep(strings, 0, 1))
    for (let i = 0; i < icicleTips.length; i++) {
      const tip = icicleTips[i]
      const flash = Math.pow(Math.max(0, sin(time * 1.35 + tip.phase)), 12) * icicleLit
      if (flash < 0.04) continue
      const warm = i % 3 === 0
      sparks.put(tip.world.x, tip.world.y, tip.world.z, 0.14 + 0.12 * flash, warm ? 1 : 0.82, warm ? 0.88 : 0.94, warm ? 0.66 : 1, 0.7 * flash, 2)
    }
    beads.instanceColor.needsUpdate = true
    uniforms.power.value[5] = windows[0]
    uniforms.power.value[6] = windows[2] * 0.72 + open * 0.68
  }
  const alone = (yes) => { window1.material.map = yes ? empty : couple }
  return { root, blockers, chimney, perch, set, alone, lamp: uniforms.lamps.value[4].clone(), glow: uniforms.lamps.value[5].clone(), door: root.localToWorld(v(door[0], 0.1, D + 0.6)), heart: root.localToWorld(v(door[0], 1.42, front + 0.2)), toWorld: (x, z) => v(CABIN.x - x, 0, CABIN.z - z) }
}

/** A heart cut in the door, with the firelight behind it. */
function heartLight(shape) {
  const geo = new T.ShapeGeometry(shape, 16)
  const { position, uv } = geo.attributes
  for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.5 + position.getX(i) * 2, 0.45 + position.getY(i) * 2)
  return geo.scale(1.15, 1.15, 1)
}

const lerpDark = (on, dim) => dim + (1.12 - dim) * on

function canvas(width, height) {
  const el = document.createElement('canvas')
  el.width = width
  el.height = height
  return [el, el.getContext('2d')]
}
function glowMap(inner = 0.2) {
  const [el, ctx] = canvas(128, 128)
  const g = ctx.createRadialGradient(64, 78, 64 * inner, 64, 64, 80)
  g.addColorStop(0, '#fff0bd')
  g.addColorStop(0.55, '#ffc267')
  g.addColorStop(1, '#e98736')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 128, 128)
  return new T.CanvasTexture(el)
}

function foyerGlowMap() {
  const [el, ctx] = canvas(256, 256)
  const g = ctx.createRadialGradient(128, 138, 12, 128, 132, 150)
  g.addColorStop(0, '#fff4cf')
  g.addColorStop(0.32, '#ffd082')
  g.addColorStop(0.68, '#d97a34')
  g.addColorStop(1, '#582814')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 256, 256)
  // Soft warm fireplace / timber framing silhouettes inside the candlelit foyer
  ctx.fillStyle = 'rgba(72, 34, 18, 0.38)'
  ctx.fillRect(0, 0, 26, 256)
  ctx.fillRect(230, 0, 26, 256)
  ctx.fillRect(0, 212, 256, 44)
  return new T.CanvasTexture(el)
}

/**
 * The two of them, by the fire: the silhouette from the old title screen, now
 * standing behind the curtains of the lit window.
 */
function coupleAtTheWindow(url) {
  const w = 512
  const h = 404
  const [el, ctx] = canvas(w, h)
  const texture = new T.CanvasTexture(el)
  texture.anisotropy = 8
  const room = () => {
    const g = ctx.createRadialGradient(w * 0.62, h * 0.78, 20, w * 0.5, h * 0.55, w * 0.72)
    g.addColorStop(0, '#fff2c4')
    g.addColorStop(0.45, '#ffc871')
    g.addColorStop(1, '#df7c34')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, h)
  }
  const curtains = () => {
    for (const s of [0, 1]) {
      ctx.save()
      if (s) {
        ctx.translate(w, 0)
        ctx.scale(-1, 1)
      }
      const g = ctx.createLinearGradient(0, 0, 130, 0)
      for (let i = 0; i <= 8; i++) g.addColorStop(i / 8, i % 2 ? 'rgba(176,58,38,.93)' : 'rgba(214,92,58,.93)')
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.moveTo(0, 0)
      ctx.lineTo(148, 0)
      ctx.quadraticCurveTo(122, h * 0.42, 46, h * 0.62)
      ctx.quadraticCurveTo(66, h * 0.84, 58, h)
      ctx.lineTo(0, h)
      ctx.fill()
      ctx.restore()
    }
    texture.needsUpdate = true
  }
  room()
  curtains()
  if (!url) return texture
  const image = new Image()
  image.onload = () => {
    // Keep only the figures; the picture's soft contour rings are darker.
    const crop = [10, 392, 470, 371]
    const [mask, ink] = canvas(w, h)
    ink.drawImage(image, ...crop, 0, 0, w, h)
    const pixels = ink.getImageData(0, 0, w, h)
    for (let i = 0; i < pixels.data.length; i += 4) {
      const figure = pixels.data[i] > 88 ? 1 : 0
      pixels.data.set([88, 34, 24, figure * 232], i)
    }
    ink.putImageData(pixels, 0, 0)
    room()
    ctx.filter = 'blur(1.6px)'
    ctx.drawImage(mask, w * 0.1, h * 0.09, w * 0.84, h * 0.91)
    ctx.filter = 'none'
    curtains()
  }
  image.src = url
  return texture
}
