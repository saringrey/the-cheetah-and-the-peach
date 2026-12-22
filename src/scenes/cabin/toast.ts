import * as THREE from 'three'
import type { Figure } from '../../hollow/girl'
import { GIRL } from '../../content/characters'
import { storybook } from '../../utils/assets'
import { clamp, clamp01, damp, mulberry32, smoothstep } from '../../utils/math'
import { CHAIR, ISLAND, STAND_Z } from './layout'

/**
 * Cinnamon toast, as plain three.js: the props, the steps, and where her hands
 * are during each. The scene owns the camera and the prompts' wording.
 */

export type ToastStep =
  | 'slice'
  | 'load'
  | 'toasting'
  | 'take'
  | 'butter'
  | 'sugar'
  | 'lift'
  | 'carry'
  | 'eat'
  | 'done'

export type ToastCue = 'slice' | 'lever' | 'pop' | 'spread' | 'shake' | 'crunch' | 'plate' | 'chime'

const TOP = ISLAND.top
const W = 0.158
const H = 0.15
const THICK = 0.024
const BOARD = { x: 0.08, z: -0.84 }
const TOASTER = { x: -0.36, z: -0.82 }
const PLATE = { x: 0.54, z: -0.84 }
const FLAT = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0))
const UPRIGHT = new THREE.Quaternion()
const IN_LOAF = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI / 2, 0))
const CUT_SECONDS = 0.95
export const TOASTING_SECONDS = 3.0
export const BITES = 3
/** Mitten half-thickness offset so IK targets touch outer crusts/rims without clipping. */
const MITTEN_PAD = 0.028

const v = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z)
const lerp = THREE.MathUtils.lerp
const arc = (from: THREE.Vector3, to: THREE.Vector3, k: number, lift: number, out: THREE.Vector3) => {
  const e = smoothstep(clamp01(k))
  out.lerpVectors(from, to, e)
  out.y += 4 * lift * e * (1 - e)
  return out
}

/** Circles bitten out of the top corner, one after another. */
const BITTEN = [
  [0.07, 0.072, 0.05],
  [0.018, 0.062, 0.056],
] as const

/** The outline of a slice, centred, with `bites` taken out of it. */
function outline(bites: number, scale = 1) {
  const points: THREE.Vector2[] = []
  const steps = 96
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2
    const c = Math.cos(a)
    const s = Math.sin(a)
    // A squircle, a little wider at the crown where the loaf rose.
    const r = 1 / (Math.abs(c) ** 4.2 + Math.abs(s) ** 4.2) ** (1 / 4.2)
    const p = new THREE.Vector2(
      c * r * (W / 2) * scale * (1 + 0.07 * smoothstep(clamp01((s - 0.1) * 2))),
      s * r * (H / 2) * scale + (s > 0 ? 0.008 * Math.cos((c * Math.PI) / 2) : 0),
    )
    for (let b = 0; b < bites; b++) {
      const [x, y, radius] = BITTEN[b]
      const dx = p.x - x
      const dy = p.y - y
      const d = Math.hypot(dx, dy)
      const tooth = radius * (1 + 0.07 * Math.sin(Math.atan2(dy, dx) * 11))
      if (d < tooth) p.set(x + (dx / (d || 1)) * tooth, y + (dy / (d || 1)) * tooth)
    }
    points.push(p)
  }
  return new THREE.Shape(points)
}
const bitten = (x: number, y: number, bites: number) =>
  BITTEN.slice(0, bites).some(([bx, by, r]) => Math.hypot(x - bx, y - by) < r * 1.08)

interface Slice {
  group: THREE.Group
  bread: THREE.Mesh
  butter: THREE.Mesh
  sugar: THREE.Mesh
  grains: THREE.Points
  face: THREE.MeshStandardMaterial
  crust: THREE.MeshStandardMaterial
  /** How far along each topping is, 0..1. */
  spread: number
  dusted: number
  bites: number
  from: THREE.Vector3
  turn: THREE.Quaternion
}

const breadShapes = new Map<string, THREE.BufferGeometry>()
function breadGeometry(bites: number) {
  const key = `bread${bites}`
  let g = breadShapes.get(key)
  if (!g) {
    g = new THREE.ExtrudeGeometry(outline(bites), {
      depth: THICK - 0.006, bevelEnabled: true, bevelSize: 0.003, bevelThickness: 0.003, bevelSegments: 2, curveSegments: 1,
    }).translate(0, 0, -(THICK - 0.006) / 2)
    breadShapes.set(key, g)
  }
  return g
}
function layerGeometry(bites: number, scale: number) {
  const key = `layer${bites}-${scale}`
  let g = breadShapes.get(key)
  if (!g) breadShapes.set(key, (g = new THREE.ShapeGeometry(outline(bites, scale), 1)))
  return g
}

/** Its own copy, because every slice browns at its own pace. */
function dough(color: string) {
  const base = storybook({ color, roughness: 0.94, rim: 0.12, gradient: 0.1 })
  const own = base.clone()
  own.onBeforeCompile = base.onBeforeCompile
  own.customProgramCacheKey = base.customProgramCacheKey
  return own
}

const GRAINS = 420
function makeSlice(seed: number): Slice {
  const face = dough('#f0dcb4')
  const crust = dough('#b97a3e')
  const group = new THREE.Group()
  const bread = new THREE.Mesh(breadGeometry(0), [face, crust])
  bread.castShadow = bread.receiveShadow = true
  const lie = THICK / 2
  const butter = new THREE.Mesh(
    layerGeometry(0, 0.86),
    new THREE.MeshStandardMaterial({
      color: '#f5ce58',
      emissive: '#5c3b08',
      emissiveIntensity: 0.18,
      roughness: 0.32,
      transparent: true,
      opacity: 0.9,
    }),
  )
  butter.position.z = lie + 0.0012
  const sugar = new THREE.Mesh(
    layerGeometry(0, 0.84),
    new THREE.MeshStandardMaterial({ color: '#8a4a1c', roughness: 0.9, transparent: true, opacity: 0 }),
  )
  sugar.position.z = lie + 0.0022
  const rand = mulberry32(seed)
  const at: number[] = []
  const tint: number[] = []
  const shades = ['#fff6e6', '#8f4c1d', '#b8692c', '#6f3712', '#ffe9c4'].map((c) => new THREE.Color(c))
  while (at.length < GRAINS * 3) {
    const x = (rand() - 0.5) * W * 0.82
    const y = (rand() - 0.5) * H * 0.82
    at.push(x, y, lie + 0.003 + rand() * 0.0012)
    shades[Math.floor(rand() * shades.length)].toArray(tint, tint.length)
  }
  const grains = new THREE.Points(
    new THREE.BufferGeometry()
      .setAttribute('position', new THREE.Float32BufferAttribute(at, 3))
      .setAttribute('color', new THREE.Float32BufferAttribute(tint, 3)),
    new THREE.PointsMaterial({ size: 0.0056, vertexColors: true }),
  )
  butter.visible = sugar.visible = grains.visible = false
  group.add(bread, butter, sugar, grains)
  return { group, bread, butter, sugar, grains, face, crust, spread: 0, dusted: 0, bites: 0, from: v(), turn: new THREE.Quaternion() }
}

function bite(slice: Slice, bites: number) {
  slice.bites = bites
  if (bites >= BITES) {
    slice.group.visible = false
    return
  }
  slice.bread.geometry = breadGeometry(bites)
  slice.butter.geometry = layerGeometry(bites, 0.86)
  slice.sugar.geometry = layerGeometry(bites, 0.84)
  const p = slice.grains.geometry.getAttribute('position') as THREE.BufferAttribute
  for (let i = 0; i < p.count; i++) if (bitten(p.getX(i), p.getY(i), bites)) p.setZ(i, -0.005)
  p.needsUpdate = true
}

const mesh = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1) => {
  const out = new THREE.Mesh(g, m)
  out.position.set(x, y, z)
  out.scale.set(sx, sy, sz)
  out.castShadow = out.receiveShadow = true
  return out
}

/** A soft round puff, for steam. */
export function puffTexture() {
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const g = c.getContext('2d')!
  const glow = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  glow.addColorStop(0, 'rgba(255,255,255,1)')
  glow.addColorStop(0.5, 'rgba(255,255,255,.35)')
  glow.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = glow
  g.fillRect(0, 0, 64, 64)
  return new THREE.CanvasTexture(c)
}

export interface ToastEvents {
  onStep: (step: ToastStep) => void
  onCue: (cue: ToastCue) => void
  /** Progress of a held step, 0..1. */
  onHold: (amount: number) => void
}

export function createToast(events: ToastEvents) {
  const root = new THREE.Group()
  const mat = {
    board: storybook({ color: '#a8713f', roughness: 0.9, rim: 0.2, gradient: 0.14 }),
    crust: storybook({ color: '#b0692f', roughness: 0.92, rim: 0.2, gradient: 0.16 }),
    steel: new THREE.MeshStandardMaterial({ color: '#c9d2da', roughness: 0.28, metalness: 0.55 }),
    handle: storybook({ color: '#4a2c1c', roughness: 0.8, rim: 0.2 }),
    red: storybook({ color: '#b23a34', roughness: 0.35, rim: 0.4, gradient: 0.16 }),
    toasterBlue: storybook({ color: '#9ec5e0', roughness: 0.32, rim: 0.42, gradient: 0.14 }),
    cream: storybook({ color: '#f3e8d6', roughness: 0.5, rim: 0.2, gradient: 0.12 }),
    butter: storybook({ color: '#f6d56e', roughness: 0.5, rim: 0.2, gradient: 0.1 }),
    sugar: storybook({ color: '#a7642f', roughness: 0.95, rim: 0.1 }),
    glass: new THREE.MeshStandardMaterial({ color: '#dfeaf2', roughness: 0.1, transparent: true, opacity: 0.28 }),
    dark: storybook({ color: '#241a17', roughness: 0.8, rim: 0.1 }),
    coat: storybook({ color: GIRL.coat, roughness: 0.84, rim: 0.14 }),
    furTrim: storybook({ color: GIRL.coatTrim, roughness: 0.95, rim: 0.18 }),
    mitten: storybook({ color: GIRL.mittens, roughness: 0.88, rim: 0.18 }),
    mittenRib: storybook({ color: '#d4be9b', roughness: 0.9, rim: 0.14 }),
    guide: new THREE.MeshBasicMaterial({ color: '#fff2cf', transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide }),
  }
  const box = new THREE.BoxGeometry(1, 1, 1)
  const can = new THREE.CylinderGeometry(0.5, 0.5, 1, 28)

  // ── the board and the loaf ─────────────────────────────────────────────
  root.add(mesh(box, mat.board, BOARD.x, TOP + 0.013, BOARD.z, 0.64, 0.026, 0.3))
  const deck = TOP + 0.026
  const LOAF = 0.2
  const loaf = new THREE.Group()
  const loafBody = new THREE.Mesh(
    new THREE.ExtrudeGeometry(outline(0), { depth: LOAF, bevelEnabled: true, bevelSize: 0.004, bevelThickness: 0.012, bevelSegments: 3 }),
    [storybook({ color: '#f0dcb4', roughness: 0.95, rim: 0.1 }), mat.crust],
  )
  loafBody.castShadow = true
  loaf.add(loafBody)
  loaf.rotation.y = Math.PI / 2
  loaf.position.set(BOARD.x - 0.02, deck + H / 2 + 0.002, BOARD.z - 0.02)
  root.add(loaf)

  // Cut guide ribbon shown over the loaf during first-person slicing.
  const cutGuide = new THREE.Mesh(new THREE.BoxGeometry(0.005, H + 0.032, 0.2), mat.guide)
  cutGuide.visible = false
  root.add(cutGuide)

  // Piece 0 lands on Screen Left (+X), Piece 1 lands on Screen Right (-X) when looking +Z.
  const slices = [makeSlice(11), makeSlice(29)]
  const cutAt = (i: number) => BOARD.x - 0.02 + i * 0.027
  slices.forEach((s, i) => {
    s.group.name = `toast-slice-${i}`
    s.group.visible = false
    root.add(s.group)
  })
  const fallen = [
    v(BOARD.x + 0.21, deck + THICK / 2, BOARD.z + 0.02),
    v(BOARD.x - 0.21, deck + THICK / 2, BOARD.z + 0.02),
  ]

  // ── the powder-blue toaster ────────────────────────────────────────────
  const toaster = new THREE.Group()
  toaster.position.set(TOASTER.x, TOP, TOASTER.z)
  const shell = new THREE.Shape()
  shell.absarc(-0.05, 0.13, 0.045, Math.PI, Math.PI / 2, true)
  shell.absarc(0.05, 0.13, 0.045, Math.PI / 2, 0, true)
  shell.lineTo(0.095, 0.012)
  shell.lineTo(-0.095, 0.012)
  const shellMesh = mesh(
    new THREE.ExtrudeGeometry(shell, { depth: 0.25, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.01, bevelSegments: 4 }).translate(0, 0, -0.125),
    mat.toasterBlue,
  )
  shellMesh.rotation.y = Math.PI / 2
  const glowing = new THREE.MeshBasicMaterial({ color: '#1a0f0b', toneMapped: false })
  toaster.add(shellMesh, mesh(box, mat.steel, 0, 0.008, 0, 0.25, 0.016, 0.17))
  for (const z of [-0.036, 0.036]) toaster.add(mesh(box, glowing, 0, 0.1825, z, 0.19, 0.004, 0.034))
  const lever = mesh(box, mat.dark, -0.15, 0.14, 0, 0.026, 0.016, 0.05)
  const dial = mesh(can, mat.steel, -0.135, 0.052, 0.055, 0.028, 0.016, 0.028)
  dial.rotation.z = Math.PI / 2
  const lamp = new THREE.PointLight('#ff7a2c', 0, 1.3, 2)
  lamp.position.set(0, 0.27, 0)
  toaster.add(lever, dial, lamp)
  root.add(toaster)
  const slot = (i: number, up = 0) => v(TOASTER.x, TOP + 0.128 + up, TOASTER.z + (i ? 0.036 : -0.036))

  // ── the plate ──────────────────────────────────────────────────────────
  const plate = new THREE.Group()
  plate.name = 'toast-plate'
  const dish = mesh(
    new THREE.LatheGeometry([[0, 0.004], [0.105, 0.004], [0.124, 0.008], [0.176, 0.022], [0.18, 0.026], [0.172, 0.026], [0.12, 0.013], [0, 0.011]].map(([x, y]) => new THREE.Vector2(x, y)), 48),
    mat.cream,
  )
  ;(dish.material as THREE.Material).side = THREE.DoubleSide
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.176, 0.0026, 6, 64).rotateX(Math.PI / 2).translate(0, 0.0255, 0), mat.red)
  plate.add(dish, rim)
  plate.position.set(PLATE.x, TOP, PLATE.z)
  root.add(plate)
  // Left slice = slices[1] (+X = screen left), Right slice = slices[0] (-X = screen right).
  const served = (i: number) => v(PLATE.x + (i ? 0.092 : -0.092), TOP + 0.013 + THICK / 2, PLATE.z)

  // ── butter, sugar, knives ──────────────────────────────────────────────
  const tray = new THREE.Group()
  tray.add(mesh(can, mat.cream, 0, 0.008, 0, 0.19, 0.016, 0.13), mesh(box, mat.butter, -0.01, 0.038, 0, 0.11, 0.045, 0.06))
  tray.position.set(0.32, TOP, -0.58)
  root.add(tray)
  const jar = new THREE.Group()
  jar.name = 'sugar-jar'
  // Origin at mid-jar so her mitten wraps around the glass body rather than its base.
  jar.add(
    mesh(can, mat.sugar, 0, -0.021, 0, 0.062, 0.062, 0.062),
    mesh(can, mat.glass, 0, -0.005, 0, 0.072, 0.1, 0.072),
    mesh(can, mat.steel, 0, 0.053, 0, 0.074, 0.02, 0.074),
  )
  const jarHome = v(0.32, TOP + 0.055, -0.82)
  jar.position.copy(jarHome)
  root.add(jar)
  const makeKnife = (length: number, width: number) => {
    const k = new THREE.Group()
    // Held at the origin; the blade points along +Z.
    k.add(mesh(box, mat.handle, 0, 0, 0, 0.018, 0.022, 0.1), mesh(box, mat.steel, 0, -0.004, 0.05 + length / 2, 0.0028, width, length))
    root.add(k)
    return k
  }
  const saw = makeKnife(0.2, 0.026)
  saw.name = 'bread-knife'
  const sawHome = v(BOARD.x - 0.25, deck + 0.012, BOARD.z - 0.04)
  saw.position.copy(sawHome)
  const spreader = makeKnife(0.115, 0.018)
  spreader.name = 'butter-knife'
  const spreadHome = v(0.28, TOP + 0.012, -0.66)
  spreader.position.copy(spreadHome)
  spreader.rotation.set(0, 1.2, Math.PI / 2)
  const dab = mesh(new THREE.SphereGeometry(0.5, 12, 8), mat.butter, 0, 0.006, 0.12, 0.02, 0.014, 0.034)
  dab.visible = false
  spreader.add(dab)

  // ── first-person coat cuffs + mittens (Hands View) ─────────────────────
  const makeFirstPersonArm = (side: -1 | 1) => {
    // Origin sits at the wrist joint; hand extends along +Z, forearm pivots coaxially along -Z.
    const armGroup = new THREE.Group()
    const palmAnchor = new THREE.Group()
    palmAnchor.position.set(0, -0.007, 0.012)

    const mittenBody = mesh(new THREE.SphereGeometry(1, 18, 14), mat.mitten, 0, 0, 0.014, 0.027, 0.02, 0.044)
    const thumb = mesh(new THREE.SphereGeometry(1, 12, 10), mat.mittenRib, -side * 0.023, 0.003, 0.004, 0.012, 0.012, 0.024)
    thumb.rotation.set(0.1, -side * 0.3, 0)

    // Single forearm pivot anchored at the wrist [0,0,0] so cuff and sleeve stay strictly coaxial.
    const forearmPivot = new THREE.Group()
    forearmPivot.rotation.set(-0.06, -side * 0.18, 0)

    const cylX = Math.PI / 2
    const ribCuff = mesh(new THREE.CylinderGeometry(0.028, 0.031, 0.046, 16), mat.mittenRib, 0, 0, -0.025)
    ribCuff.rotation.set(cylX, 0, 0)
    const furCuff = mesh(new THREE.TorusGeometry(0.034, 0.013, 12, 22), mat.furTrim, 0, 0, -0.046)
    const wristCap = mesh(new THREE.CylinderGeometry(0.032, 0.038, 0.024, 16), mat.coat, 0, 0, -0.043)
    wristCap.rotation.set(cylX, 0, 0)
    const sleeve = mesh(new THREE.CylinderGeometry(0.038, 0.055, 0.42, 18), mat.coat, 0, 0, -0.255)
    sleeve.rotation.set(cylX, 0, 0)

    forearmPivot.add(ribCuff, furCuff, wristCap, sleeve)
    armGroup.add(mittenBody, thumb, palmAnchor, forearmPivot)
    return { armGroup, palmAnchor }
  }
  const fpHands = new THREE.Group()
  fpHands.visible = false
  const fpLeft = makeFirstPersonArm(1) // +X = screen left
  const fpRight = makeFirstPersonArm(-1) // -X = screen right
  fpHands.add(fpLeft.armGroup, fpRight.armGroup)
  root.add(fpHands)

  // ── falling sugar ──────────────────────────────────────────────────────
  const FALL = 120
  const falling = new Float32Array(FALL * 3).fill(-9)
  const speed = new Float32Array(FALL)
  const stop = new Float32Array(FALL)
  const shower = new THREE.Points(
    new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(falling, 3)),
    new THREE.PointsMaterial({ size: 0.0052, color: '#d9955a' }),
  )
  shower.frustumCulled = false
  root.add(shower)
  let nextGrain = 0

  // ── steam ──────────────────────────────────────────────────────────────
  const puff = puffTexture()
  const steam = Array.from({ length: 9 }, (_, i) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: puff, transparent: true, opacity: 0, depthWrite: false, color: '#f4e9dc' }))
    root.add(s)
    return { s, at: i / 9 }
  })
  const vent = v()
  let warmth = 0

  // ── the steps ──────────────────────────────────────────────────────────
  let step: ToastStep = 'slice'
  let t = 0
  /** Seconds into a one-off action inside a step, or -1. */
  let act = -1
  let count = 0
  let hold = 0
  let sound = 0
  let sitting = 0
  let sliceMotion = 0
  let handsView = false
  const pointer = { nx: 0, ny: 0, down: false, moveAccum: 0, vel: 0, active: false, smoothX: 0, smoothY: 0 }

  const next = (to: ToastStep) => {
    step = to
    t = 0
    act = -1
    count = 0
    hold = 0
    sliceMotion = 0
    events.onHold(0)
    events.onStep(to)
  }
  const pin = (s: Slice) => {
    s.from.copy(s.group.position)
    s.turn.copy(s.group.quaternion)
  }
  const send = (s: Slice, to: THREE.Vector3, turn: THREE.Quaternion, k: number, lift: number) => {
    arc(s.from, to, k, lift, s.group.position)
    s.group.quaternion.slerpQuaternions(s.turn, turn, smoothstep(clamp01(k)))
  }

  /** Where each mitten should be, in the world, and how firmly. */
  const hands = [0, 1].map(() => ({ at: v(), goal: v(), want: 0, amount: 0, snap: false }))
  const put = (i: 0 | 1, x: number, y: number, z: number, snap = false) => {
    const h = hands[i]
    if (h.amount < 0.02 || snap) h.at.set(x, y, z)
    h.goal.set(x, y, z)
    h.want = 1
    h.snap = snap
    if (snap) h.amount = Math.max(h.amount, 0.96)
  }
  /** Outward-padded crust grip so mittens touch outer bread edges without clipping. */
  const crustGrip = (s: Slice, side = 0, out = v()) => {
    if (side === 0) {
      return out.set(0, H * 0.5 + 0.024, 0.012).applyQuaternion(s.group.quaternion).add(s.group.position)
    }
    const sign = Math.sign(side)
    return out.set(sign * (W * 0.46 + 0.025), -0.022, 0.012).applyQuaternion(s.group.quaternion).add(s.group.position)
  }
  const spreadTip = v()
  const lidSpot = v()
  const look = { x: 0, y: 0, goalX: 0, goalY: 0 }
  const brown = new THREE.Color()

  const emitSugarOver = (worldX: number, worldZ: number, dt: number, time: number) => {
    if ((sound -= dt) <= 0) {
      sound = 0.23
      events.onCue('shake')
    }
    jar.localToWorld(lidSpot.set(0, 0.06, 0))
    const emitX = handsView ? worldX : lidSpot.x
    const emitY = handsView ? TOP + 0.19 + 0.015 * Math.sin(time * 24) : lidSpot.y
    const emitZ = handsView ? worldZ : lidSpot.z
    for (let n = 0; n < 4; n++) {
      const i = nextGrain++ % FALL
      falling[i * 3] = emitX + (Math.random() - 0.5) * 0.06
      falling[i * 3 + 1] = emitY
      falling[i * 3 + 2] = emitZ + (Math.random() - 0.5) * 0.06
      speed[i] = 0.14
      stop[i] = TOP + 0.036
    }
  }

  /**
   * @param press a fresh press this frame, @param held the button is down
   * @returns where along the island she should be standing
   */
  function update(dt: number, time: number, press: boolean, held: boolean) {
    t += dt
    if (act >= 0) act += dt
    hands[0].want = hands[1].want = 0
    hands[0].snap = hands[1].snap = false
    look.goalX = -0.3
    look.goalY = 0
    let stand = 0
    let steaming = 0

    pointer.smoothX = damp(pointer.smoothX, pointer.nx, 16, dt)
    pointer.smoothY = damp(pointer.smoothY, pointer.ny, 16, dt)
    const ptrMove = pointer.moveAccum
    pointer.moveAccum = 0
    pointer.vel = damp(pointer.vel, ptrMove / Math.max(dt, 0.008), 10, dt)

    if (step === 'slice') {
      stand = BOARD.x + 0.02
      const x = cutAt(count)
      const steadyX = Math.min(BOARD.x + 0.14, x + 0.095)
      if (act < 0 && press && count < 2) {
        act = 0
        events.onCue('slice')
      }
      if (handsView && act < 0 && count < 2 && ptrMove > 0.002) {
        const ptrWorldX = BOARD.x - pointer.smoothX * 0.24
        if (Math.abs(ptrWorldX - x) < 0.19) {
          const prev = sliceMotion
          sliceMotion = clamp01(sliceMotion + ptrMove * 0.58)
          if (Math.floor(prev * 4) !== Math.floor(sliceMotion * 4)) events.onCue('slice')
          const s = slices[count]
          if (!s.group.visible && sliceMotion > 0.18) {
            s.group.visible = true
            s.group.position.set(x + 0.0135, deck + H / 2 + 0.002, BOARD.z - 0.02)
            s.group.quaternion.copy(IN_LOAF)
            pin(s)
            loafBody.scale.z = (LOAF - (count + 1) * 0.027) / LOAF
            loaf.position.x = cutAt(count + 1)
          }
          if (sliceMotion >= 1) {
            act = CUT_SECONDS
            sliceMotion = 0
          }
        }
      }
      if (act >= 0) {
        const k = act / CUT_SECONDS
        const down = smoothstep(clamp01((k - 0.08) / 0.84))
        const stroke = 0.036 * Math.sin(act * 22) * clamp01(k * 5) * (1 - smoothstep(clamp01((k - 0.85) / 0.15)))
        put(1, x, lerp(deck + H + 0.028, deck + 0.036, down), BOARD.z - 0.155 + stroke, true)
        put(0, steadyX, deck + H + MITTEN_PAD, BOARD.z - 0.02)
        const s = slices[count]
        if (!s.group.visible && k > 0.1) {
          s.group.visible = true
          s.group.position.set(x + 0.0135, deck + H / 2 + 0.002, BOARD.z - 0.02)
          s.group.quaternion.copy(IN_LOAF)
          pin(s)
          loafBody.scale.z = (LOAF - (count + 1) * 0.027) / LOAF
          loaf.position.x = cutAt(count + 1)
        }
        if (k >= 1) {
          send(s, fallen[count], FLAT, (act - CUT_SECONDS) / 0.34, 0.03)
          if (act > CUT_SECONDS + 0.4) {
            act = -1
            count++
            events.onStep('slice')
            if (count === 2) next('load')
          }
        }
      } else {
        put(1, x, deck + H + 0.028, BOARD.z - 0.155)
        put(0, steadyX, deck + H + MITTEN_PAD, BOARD.z - 0.02)
      }
      cutGuide.visible = handsView && count < 2 && act < 0
      cutGuide.position.set(x, deck + H / 2 + 0.005, BOARD.z - 0.02)
    } else {
      cutGuide.visible = false
    }

    if (step === 'load') {
      stand = act < 0 ? BOARD.x - 0.08 : lerp(BOARD.x - 0.08, TOASTER.x + 0.12, smoothstep(clamp01(act / 0.65)))
      if (act < 0 && press) {
        act = 0
        pin(slices[1])
      }
      const g = v()
      if (act < 0) {
        crustGrip(slices[1], 0, g)
        put(1, g.x, g.y + 0.032, g.z - 0.02)
      } else if (act < 0.2) {
        crustGrip(slices[1], 0, g)
        put(1, g.x, g.y, g.z, true)
      } else if (act < 0.86) {
        const k = (act - 0.2) / 0.66
        send(slices[1], slot(1), UPRIGHT, k, 0.16)
        crustGrip(slices[1], 0, g)
        put(1, g.x, g.y, g.z, true)
      } else if (act < 1.1) {
        send(slices[1], slot(1), UPRIGHT, 1, 0)
        if (count === 0) {
          count = 1
          pin(slices[0])
        }
        const k = smoothstep(clamp01((act - 0.86) / 0.24))
        const from = crustGrip(slices[1], 0, v())
        crustGrip(slices[0], 0, g)
        put(1, lerp(from.x, g.x, k), lerp(from.y, g.y, k) + 0.05 * Math.sin(k * Math.PI), lerp(from.z, g.z, k), true)
      } else if (act < 1.76) {
        const k = (act - 1.1) / 0.66
        send(slices[0], slot(0), UPRIGHT, k, 0.16)
        crustGrip(slices[0], 0, g)
        put(1, g.x, g.y, g.z, true)
      } else if (act < 1.94) {
        send(slices[0], slot(0), UPRIGHT, 1, 0)
        const k = smoothstep(clamp01((act - 1.76) / 0.18))
        crustGrip(slices[0], 0, g)
        put(1, lerp(g.x, TOASTER.x - 0.175, k), lerp(g.y, TOP + 0.145, k), lerp(g.z, TOASTER.z, k), true)
      } else {
        send(slices[0], slot(0), UPRIGHT, 1, 0)
        const k = clamp01((act - 1.94) / 0.18)
        put(1, TOASTER.x - 0.175, TOP + lerp(0.145, 0.055, k), TOASTER.z, true)
        lever.position.y = lerp(0.14, 0.05, k)
        slices.forEach((one, i) => one.group.position.copy(slot(i, -0.062 * k)))
        if (k >= 1) {
          events.onCue('lever')
          next('toasting')
        }
      }
    } else if (step === 'toasting') {
      stand = TOASTER.x + 0.16
      const k = t / TOASTING_SECONDS
      const rub = 0.014 * Math.sin(time * 9) * clamp01(t - 0.6)
      const away = smoothstep(clamp01((t - 1.4) / 0.7)) * (1 - smoothstep(clamp01((t - 3.7) / 0.6)))
      put(0, stand + 0.035, 1.0 + rub, STAND_Z + 0.25)
      put(1, stand - 0.035, 1.0 - rub, STAND_Z + 0.25)
      look.goalY = 1.15 * away + 0.45 * (1 - away)
      look.goalX = lerp(-0.38, 0.12, away)
      for (const s of slices) {
        s.face.color.set('#f0dcb4').lerp(brown.set('#cf8d43'), smoothstep(clamp01(k)))
        s.crust.color.set('#b97a3e').lerp(brown.set('#8a4c1f'), smoothstep(clamp01(k)))
      }
      if (k >= 1) {
        events.onCue('pop')
        next('take')
      }
    } else if (step === 'take') {
      stand = act < 0
        ? TOASTER.x + 0.16
        : lerp(TOASTER.x + 0.16, PLATE.x - 0.04, smoothstep(clamp01((act - 0.18) / 0.92)))
      steaming = 1
      lever.position.y = damp(lever.position.y, 0.14, 30, dt)
      if (act < 0) {
        const jump = t < 0.5 ? 4 * 0.2 * (t / 0.5) * (1 - t / 0.5) : 0
        slices.forEach((s, i) => s.group.position.copy(slot(i, 0.045 * clamp01(t / 0.12) + jump * (i ? 1 : 0.82))))
        const start = smoothstep(clamp01(t / 0.12)) * (1 - smoothstep(clamp01((t - 0.55) / 0.5)))
        put(0, stand + 0.1 + 0.05 * start, 0.98 + 0.18 * start, STAND_Z + 0.24)
        put(1, stand - 0.1 - 0.05 * start, 0.98 + 0.18 * start, STAND_Z + 0.24)
        look.goalY = 0.45
        if (press && t > 0.7) {
          act = 0
          slices.forEach(pin)
        }
      } else if (act < 0.24) {
        const g0 = crustGrip(slices[0], -1, v())
        const g1 = crustGrip(slices[1], 1, v())
        put(1, g0.x, g0.y, g0.z, true)
        put(0, g1.x, g1.y, g1.z, true)
      } else {
        const k = (act - 0.24) / 1.05
        const g = v()
        slices.forEach((s, i) => {
          send(s, served(i), FLAT, k - (i ? 0 : 0.08), 0.12)
          crustGrip(s, i ? 1 : -1, g)
          put(i ? 0 : 1, g.x, g.y, g.z, true)
        })
        if (k >= 1.15) {
          events.onCue('plate')
          next('butter')
        }
      }
    } else if (step === 'butter') {
      stand = PLATE.x - 0.04
      steaming = 1
      if (held) {
        const rate = dt / 1.3
        if (slices[0].spread < 1) slices[0].spread = clamp01(slices[0].spread + rate)
        else slices[1].spread = clamp01(slices[1].spread + rate)
      } else if (press) {
        if (slices[0].spread < 1) slices[0].spread = clamp01(slices[0].spread + 0.16)
        else slices[1].spread = clamp01(slices[1].spread + 0.16)
      }
      if (handsView && ptrMove > 0.002) {
        const gain = ptrMove * (pointer.down ? 0.92 : 0.72)
        if (pointer.smoothX < -0.03) {
          slices[1].spread = clamp01(slices[1].spread + gain)
        } else if (pointer.smoothX > 0.03) {
          slices[0].spread = clamp01(slices[0].spread + gain)
        }
      }
      hold = (slices[0].spread + slices[1].spread) * 0.5
      events.onHold(hold)
      const working = (held || (handsView && pointer.vel > 0.18)) && hold < 1
      if (working && (sound -= dt) <= 0) {
        sound = 0.32
        events.onCue('spread')
      }
      const targetIdx = slices[0].spread < 1 ? 0 : 1
      const at = served(targetIdx)
      if (handsView && pointer.active) {
        spreadTip.set(
          PLATE.x - pointer.smoothX * 0.23,
          TOP + 0.036 + (pointer.vel > 0.15 ? 0 : 0.022),
          PLATE.z - pointer.smoothY * 0.15,
        )
      } else {
        const along = targetIdx === 0 ? slices[0].spread : slices[1].spread
        spreadTip.set(
          at.x - 0.048 + 0.096 * along,
          at.y + THICK / 2 + 0.005 + (working ? 0 : 0.026),
          at.z + (working ? 0.036 * Math.sin(time * 13) : 0),
        )
      }
      put(1, spreadTip.x - 0.026, spreadTip.y + 0.046, spreadTip.z - 0.108, working)
      put(0, PLATE.x + 0.194, TOP + 0.018, PLATE.z - 0.015)
      if (slices[0].spread >= 1 && slices[1].spread >= 1) next('sugar')
    } else if (step === 'sugar') {
      stand = PLATE.x - 0.04
      steaming = 0.8
      if (held) {
        slices[0].dusted = clamp01(slices[0].dusted + dt / 2.8)
        slices[1].dusted = clamp01(slices[1].dusted + dt / 2.8)
      } else if (press) {
        slices[0].dusted = clamp01(slices[0].dusted + 0.12)
        slices[1].dusted = clamp01(slices[1].dusted + 0.12)
      }
      if (handsView && ptrMove > 0.002) {
        const gain = ptrMove * 0.78
        if (pointer.smoothX < -0.03) {
          slices[1].dusted = clamp01(slices[1].dusted + gain)
        } else if (pointer.smoothX > 0.03) {
          slices[0].dusted = clamp01(slices[0].dusted + gain)
        }
      }
      hold = (slices[0].dusted + slices[1].dusted) * 0.5
      events.onHold(hold)
      const ptrWorking = handsView && pointer.vel > 0.16 && hold < 1
      const working = (held || ptrWorking) && hold < 1
      const sweep = handsView && pointer.active
        ? PLATE.x - pointer.smoothX * 0.23
        : PLATE.x + 0.095 * Math.sin(hold * Math.PI * 5 - 1.57)
      const sweepZ = handsView && pointer.active ? PLATE.z - pointer.smoothY * 0.15 : PLATE.z - 0.025
      put(1, sweep, TOP + 0.215 + (working ? 0.018 * Math.sin(time * 27) : 0), sweepZ, working)
      put(0, PLATE.x + 0.194, TOP + 0.018, PLATE.z - 0.015)
      if (working) emitSugarOver(sweep, sweepZ, dt, time)
      if (slices[0].dusted >= 1 && slices[1].dusted >= 1) {
        events.onCue('chime')
        next('lift')
      }
    } else if (step === 'lift') {
      stand = PLATE.x
      steaming = 0.8
      put(0, PLATE.x + 0.188, TOP + 0.014, PLATE.z - 0.01, true)
      put(1, PLATE.x - 0.188, TOP + 0.014, PLATE.z - 0.01, true)
      if (press && t > 0.08) next('carry')
    } else if (step === 'eat') {
      steaming = 0.5
      if (act < 0 && press && count < BITES && sitting > 0.97) act = 0
      const s = slices[0]
      if (act >= 0) {
        look.goalX = -0.06
        if (act > 0.72 && s.bites === count) {
          bite(s, count + 1)
          events.onCue('crunch')
        }
        if (act > 1.72) {
          act = -1
          count++
          events.onStep('eat')
          if (count === BITES) next('done')
        }
      } else look.goalX = t < 1 ? -0.22 : -0.04
    } else if (step === 'done') look.goalX = -0.16

    // Tools that are not in a hand go home.
    if (step !== 'slice') settle(saw, sawHome, v(0, 0.35, Math.PI / 2), dt)
    if (step !== 'butter') settle(spreader, spreadHome, v(0, 1.2, Math.PI / 2), dt)
    if (step !== 'sugar') settle(jar, jarHome, v(), dt)
    dab.visible = step === 'butter'

    const heat = step === 'toasting' ? clamp01(t / 1.2) : 0
    warmth = damp(warmth, heat, 6, dt)
    glowing.color.set('#1a0f0b').lerp(brown.set('#ff6a22'), warmth * (0.9 + 0.1 * Math.sin(time * 17)))
    lamp.intensity = warmth * 1.1

    for (const s of slices) {
      s.butter.visible = s.spread > 0.01
      s.butter.scale.x = Math.max(0.02, s.spread)
      s.butter.position.x = -(1 - s.spread) * W * 0.43
      s.sugar.visible = s.grains.visible = s.dusted > 0.01
      ;(s.sugar.material as THREE.MeshStandardMaterial).opacity = s.dusted * 0.7
      s.grains.geometry.setDrawRange(0, Math.floor(s.dusted * GRAINS))
    }
    for (let i = 0; i < FALL; i++) {
      if (falling[i * 3 + 1] < stop[i]) {
        falling[i * 3 + 1] = -9
        continue
      }
      speed[i] += 5 * dt
      falling[i * 3 + 1] -= speed[i] * dt
    }
    shower.geometry.attributes.position.needsUpdate = true

    if (step === 'take' && act < 0) vent.set(TOASTER.x, TOP + 0.24, TOASTER.z)
    else plate.getWorldPosition(vent).setY(vent.y + 0.05)
    for (const one of steam) {
      one.at += dt * 0.34
      if (one.at > 1) one.at -= 1
      const a = one.at
      const n = one.s.id
      one.s.position.set(vent.x + 0.07 * Math.sin(n * 2.3) + 0.03 * Math.sin(time * 1.3 + n), vent.y + a * 0.34, vent.z + 0.05 * Math.sin(n * 4.1))
      one.s.scale.setScalar(0.05 + 0.16 * a)
      const m = one.s.material
      m.opacity = damp(m.opacity, steaming * 0.13 * Math.sin(a * Math.PI), 4, dt)
    }

    // Drive expressive first-person coat cuffs + mittens when Hands View is active.
    const nextFpVisible = handsView && (step === 'slice' || step === 'load' || step === 'toasting' || step === 'take' || step === 'butter' || step === 'sugar')
    const snapFp = nextFpVisible && !fpHands.visible
    fpHands.visible = nextFpVisible
    if (fpHands.visible) {
      updateHandsViewPose(dt, time, snapFp)
    }
    return stand
  }

  const fpPos = v()
  function updateHandsViewPose(dt: number, time: number, snap = false) {
    const hover = 0.005 * Math.sin(time * 2.6)
    const kFast = snap ? 1 : 1 - Math.exp(-26 * dt)
    const kMid = snap ? 1 : 1 - Math.exp(-22 * dt)
    const kSoft = snap ? 1 : 1 - Math.exp(-14 * dt)
    if (step === 'slice') {
      const cutX = cutAt(Math.min(1, count))
      const targetX = act >= 0 ? cutX : clamp(BOARD.x - pointer.smoothX * 0.22, BOARD.x - 0.22, cutX + 0.065)
      const targetZ = act >= 0
        ? BOARD.z - 0.16 + 0.035 * Math.sin(act * 22)
        : clamp(BOARD.z - 0.08 - pointer.smoothY * 0.14, BOARD.z - 0.22, BOARD.z + 0.05)
      const cutDepth = act >= 0 ? 0.09 * smoothstep(clamp01(act / CUT_SECONDS)) : 0.06 * sliceMotion
      fpRight.armGroup.position.lerp(fpPos.set(targetX, deck + H + 0.03 - cutDepth + hover, targetZ), snap ? 1 : 1 - Math.exp(-24 * dt))
      fpRight.armGroup.rotation.set(-0.08 - 0.06 * sliceMotion, 0.04, 0.1)
      fpLeft.armGroup.position.lerp(fpPos.set(Math.min(BOARD.x + 0.18, cutX + 0.135), deck + H + 0.024 + hover, BOARD.z - 0.02), kSoft)
      fpLeft.armGroup.rotation.set(0.1, -0.14, 0.14)
      fpRight.palmAnchor.getWorldPosition(palm)
      saw.position.copy(palm)
      saw.quaternion.slerp(turn.setFromEuler(euler.set(0.06 + 0.08 * Math.sin(time * 10) * clamp01(pointer.vel * 0.4), 0, 0)), snap ? 1 : 1 - Math.exp(-20 * dt))
    } else if (step === 'butter') {
      const aimX = pointer.active ? clamp(PLATE.x - pointer.smoothX * 0.22, PLATE.x - 0.22, PLATE.x + 0.22) : spreadTip.x
      const aimZ = pointer.active ? clamp(PLATE.z - pointer.smoothY * 0.09, PLATE.z - 0.075, PLATE.z + 0.1) : spreadTip.z
      const targetY = TOP + 0.092 + (pointer.down ? -0.01 : 0) + hover
      fpRight.armGroup.position.lerp(fpPos.set(aimX - 0.04, targetY, aimZ - 0.105), kFast)
      fpRight.armGroup.rotation.set(0.22, 0.26, -0.08)
      fpLeft.armGroup.position.lerp(fpPos.set(PLATE.x + 0.205, TOP + 0.042 + hover, PLATE.z - 0.02), kSoft)
      fpLeft.armGroup.rotation.set(0.14, -0.22, 0.18)
      fpRight.palmAnchor.getWorldPosition(palm)
      spreader.position.copy(palm)
      spreadTip.set(aimX, TOP + 0.035, aimZ)
      bladeAim.lookAt(spreadTip, palm, upAxis)
      turn.setFromRotationMatrix(bladeAim).multiply(bladeRoll.setFromAxisAngle(zAxis, 1.05))
      spreader.quaternion.slerp(turn, snap ? 1 : 1 - Math.exp(-24 * dt))
    } else if (step === 'sugar') {
      const targetX = pointer.active ? clamp(PLATE.x - pointer.smoothX * 0.22, PLATE.x - 0.22, PLATE.x + 0.22) : hands[1].at.x
      const targetZ = pointer.active ? clamp(PLATE.z - pointer.smoothY * 0.12, PLATE.z - 0.12, PLATE.z + 0.12) : hands[1].at.z
      const shakeTilt = Math.min(0.45, pointer.vel * 0.16) * Math.sin(time * 24)
      fpRight.armGroup.position.lerp(fpPos.set(targetX, TOP + 0.21 + hover, targetZ - 0.03), kFast)
      fpRight.armGroup.rotation.set(0.1, 0.12, 0.24 + shakeTilt)
      fpLeft.armGroup.position.lerp(fpPos.set(PLATE.x + 0.205, TOP + 0.042 + hover, PLATE.z - 0.02), kSoft)
      fpLeft.armGroup.rotation.set(0.14, -0.22, 0.18)
      fpRight.palmAnchor.getWorldPosition(palm)
      jar.position.copy(palm)
      jar.quaternion.slerp(turn.setFromEuler(euler.set(Math.PI * 0.78, 0, shakeTilt)), kMid)
    } else if (step === 'load') {
      fpRight.armGroup.position.lerp(fpPos.set(hands[1].at.x, Math.max(TOP + 0.04, hands[1].at.y + 0.01), hands[1].at.z - 0.02), snap ? 1 : 1 - Math.exp(-20 * dt))
      fpRight.armGroup.rotation.set(0.06, 0.08, -0.1)
      fpLeft.armGroup.position.lerp(fpPos.set(BOARD.x + 0.22, TOP + 0.028 + hover, STAND_Z + 0.22), kSoft)
      fpLeft.armGroup.rotation.set(0.08, -0.14, 0.14)
    } else {
      // toasting / take: follow the live hand IK goals cleanly.
      fpRight.armGroup.position.lerp(fpPos.set(hands[1].at.x, Math.max(TOP + 0.04, hands[1].at.y + 0.01), hands[1].at.z - 0.02), snap ? 1 : 1 - Math.exp(-20 * dt))
      fpRight.armGroup.rotation.set(0.06, 0.08, -0.1)
      fpLeft.armGroup.position.lerp(fpPos.set(hands[0].at.x, Math.max(TOP + 0.04, hands[0].at.y + 0.01), hands[0].at.z - 0.02), snap ? 1 : 1 - Math.exp(-20 * dt))
      fpLeft.armGroup.rotation.set(0.06, -0.08, 0.1)
    }
  }

  const turn = new THREE.Quaternion()
  const euler = new THREE.Euler()
  function settle(tool: THREE.Object3D, home: THREE.Vector3, angles: THREE.Vector3, dt: number) {
    const k = 1 - Math.exp(-7 * dt)
    tool.position.lerp(home, k)
    tool.quaternion.slerp(turn.setFromEuler(euler.set(angles.x, angles.y, angles.z)), k)
  }
  const palm = v()
  const bladeAim = new THREE.Matrix4()
  const bladeRoll = new THREE.Quaternion()
  const upAxis = v(0, 1, 0)
  const zAxis = v(0, 0, 1)
  function grip(tool: THREE.Object3D, x: number, y: number, z: number, dt: number, lift = 0) {
    tool.position.copy(palm)
    tool.position.y += lift
    tool.quaternion.slerp(turn.setFromEuler(euler.set(x, y, z)), 1 - Math.exp(-20 * dt))
  }

  const spot = v()
  const mouthLocal = v()
  const slicePos = v()
  /** Runs after her everyday pose each frame, and has the last word. */
  function pose(figure: Figure, dt: number, time: number) {
    const carrying = step === 'carry' || step === 'eat' || step === 'done'
    let eatUp = 0
    if (carrying) {
      figure.sit(smoothstep(sitting), CHAIR.seat / 0.93)
      if (plate.parent !== figure.root) {
        // While the plate is still under them, so they ride along in place.
        slices.forEach((s) => plate.attach(s.group))
        figure.root.add(plate)
        plate.scale.setScalar(1 / 0.93)
      }
      const e = smoothstep(sitting)
      plate.position.set(lerp(0, -0.025, e), lerp(0.92, 0.69, e), lerp(-0.265, -0.275, e))
      // Keep the plate aligned as she lifted it from the counter: slices[0] sits on her right (+X) side.
      plate.rotation.set(0, Math.PI + 0.12 * e, 0)
      const inHand = (i: 0 | 1, x: number, y: number, z: number) => {
        figure.root.localToWorld(spot.set(plate.position.x + x, plate.position.y + y, plate.position.z + z))
        put(i, spot.x, spot.y, spot.z, true)
        hands[i].at.copy(spot)
        hands[i].amount = 1
      }
      inHand(0, -0.184, 0.012, 0.012)
      if (step === 'carry' || step === 'done' || sitting <= 0.92) {
        inHand(1, 0.184, 0.012, 0.012)
      } else if (step === 'eat') {
        // Pick slices[0] up from the right side of the plate, bring its bitten corner to her lips, and lower it.
        eatUp = act < 0 ? 0 : smoothstep(clamp01(act / 0.62)) * (1 - smoothstep(clamp01((act - 0.98) / 0.68)))
        figure.head.localToWorld(mouthLocal.set(0, 0.036, -0.098))
        figure.root.worldToLocal(mouthLocal)
        const restX = plate.position.x + 0.092
        const restY = plate.position.y + 0.062
        const restZ = plate.position.z - 0.012
        slicePos.set(
          lerp(restX, mouthLocal.x + 0.052, eatUp),
          lerp(restY, mouthLocal.y - 0.012, eatUp),
          lerp(restZ, mouthLocal.z - 0.066, eatUp),
        )
        const s = slices[0]
        if (s.group.parent !== figure.root && s.bites < BITES) {
          figure.root.add(s.group)
          s.group.scale.setScalar(1 / 0.93)
        }
        s.group.position.copy(slicePos)
        // Topping (+Z) faces up (+Y), tilted gently toward her face; bitten corner (+X,+Y) points at her lips.
        s.group.quaternion.setFromEuler(
          euler.set(-Math.PI / 2 + 0.34 * eatUp, Math.PI * 1.05, 0.1 * eatUp, 'YXZ'),
        )
        // Right mitten grips the outer bottom-right crust rim cleanly from underneath without clipping.
        figure.root.localToWorld(spot.set(slicePos.x + 0.072, slicePos.y - 0.016, slicePos.z - 0.064))
        put(1, spot.x, spot.y, spot.z, true)
        hands[1].at.copy(spot)
        hands[1].amount = 1
      }
    }
    look.x = damp(look.x, look.goalX, 5, dt)
    look.y = damp(look.y, look.goalY, 4, dt)
    const bowed = step === 'carry' ? 0.25 : 1
    figure.head.rotation.x += look.x * bowed
    figure.head.rotation.y += look.y
    if (!carrying) figure.root.children[0].rotation.x -= 0.02

    hands.forEach((h, i) => {
      h.amount = h.snap ? 1 : damp(h.amount, h.want, 12, dt)
      const k = h.snap ? 1 : 1 - Math.exp(-(carrying ? 18 : 16) * dt)
      h.at.lerp(h.goal, k)
      figure.root.worldToLocal(spot.copy(h.at))
      figure.reach(i as 0 | 1, spot, h.amount)
    })

    if (!fpHands.visible) {
      figure.palm(1, palm)
      if (step === 'slice') {
        grip(saw, act >= 0 ? -0.02 : -0.08, 0, 0, dt)
      } else if (step === 'butter') {
        spreader.position.copy(palm)
        // Aim the +Z blade directly from her palm onto the buttering point on the toast, rolled flat.
        bladeAim.lookAt(spreadTip, palm, upAxis)
        turn.setFromRotationMatrix(bladeAim).multiply(bladeRoll.setFromAxisAngle(v(0, 0, 1), 1.05))
        spreader.quaternion.slerp(turn, 1 - Math.exp(-22 * dt))
      } else if (step === 'sugar') {
        const working = hold > 0 && hold < 1
        grip(jar, Math.PI * 0.76, 0, working ? 0.18 * Math.sin(time * 27) : 0.08, dt)
      }
    }
  }

  return {
    root,
    update,
    pose,
    get step() { return step },
    /** How many cuts or bites so far. */
    get count() { return count },
    /** Busy with something that needs no button. */
    get busy() { return act >= 0 || step === 'toasting' || (step === 'take' && t < 0.7) },
    set sitting(amount: number) { sitting = amount },
    get sitting() { return sitting },
    setHandsView(active: boolean) {
      handsView = active
      if (!active) {
        fpHands.visible = false
        pointer.active = false
        pointer.down = false
        pointer.moveAccum = 0
        pointer.vel = 0
      }
    },
    drivePointer(nx: number, ny: number, down: boolean, movedDist: number) {
      pointer.nx = clamp(nx, -1, 1)
      pointer.ny = clamp(ny, -1, 1)
      pointer.down = down
      pointer.active = true
      if (movedDist > 0) pointer.moveAccum += Math.min(0.5, movedDist)
    },
    getSliceProgress() {
      if (step === 'slice') {
        return {
          left: slices[0].group.visible ? 1 : count === 0 ? sliceMotion : 0,
          right: slices[1].group.visible ? 1 : count === 1 ? sliceMotion : 0,
        }
      }
      if (step === 'butter') return { left: slices[1].spread, right: slices[0].spread }
      if (step === 'sugar') return { left: slices[1].dusted, right: slices[0].dusted }
      return { left: 0, right: 0 }
    },
    get anchors() { return { board: BOARD, toaster: TOASTER, plate: PLATE, top: TOP } },
    eat: () => next('eat'),
    dispose() {
      // Only out of her hands: in development this also runs straight after mounting.
      if (plate.parent !== root) plate.removeFromParent()
      slices.forEach((s) => {
        if (s.group.parent !== root && s.group.parent !== plate) s.group.removeFromParent()
      })
      lamp.dispose()
      puff.dispose()
    },
  }
}
export type Toast = ReturnType<typeof createToast>
