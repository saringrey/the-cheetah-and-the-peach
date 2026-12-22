import { useEffect, useState } from 'react'
import * as THREE from 'three'
import { readMesh, type ScanDoc, type ScanMeshDef } from '../../hollow/scans'
import { Geometry, spruce, tuft, V } from '../../hollow/trees'
import { mulberry32 } from '../../utils/math'

/* ────────────────────────────────────────────────────────────────────────────
 * Shared Hollow-grade rendering assets for the R3F story engine:
 * - Seamless multi-octave procedural cloud/noise texture
 * - Dynamic 1024x1024 baked Ground Ambient Occlusion (AO) contact shadow map
 * - Poly Haven CC0 albedo + normal maps and photogrammetry scans (/hollow/*)
 * - Procedural multi-limb furrowed-bark hardwood & spruce geometries
 * ──────────────────────────────────────────────────────────────────────────── */

export const GROUND_AO_SPAN = 480 // covers [-240..240] in X and Z

let cloudTex: THREE.CanvasTexture | null = null

/** Seamless multi-octave noise texture (same algorithm as the snow level). */
export function getCloudTexture(): THREE.CanvasTexture {
  if (cloudTex) return cloudTex
  if (typeof document === 'undefined') {
    const data = new Uint8Array([128, 128, 128, 255])
    const fallback = new THREE.DataTexture(data, 1, 1)
    fallback.wrapS = fallback.wrapT = THREE.RepeatWrapping
    fallback.needsUpdate = true
    return fallback as unknown as THREE.CanvasTexture
  }

  const rand = mulberry32(27281)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 256
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    cloudTex = new THREE.CanvasTexture(canvas)
    return cloudTex
  }
  ctx.fillStyle = '#808080'
  ctx.fillRect(0, 0, 256, 256)

  const layer = document.createElement('canvas')
  const tile = document.createElement('canvas')
  let s = 172
  for (let size = 8; size <= 128; size *= 2) {
    layer.width = layer.height = size
    const l = layer.getContext('2d')!
    const img = l.createImageData(size, size)
    for (let i = 0; i < img.data.length; i += 4) {
      const c = (rand() * 255) | 0
      img.data[i] = c
      img.data[i + 1] = c
      img.data[i + 2] = c
      img.data[i + 3] = 255
    }
    l.putImageData(img, 0, 0)

    tile.width = tile.height = size + 2
    const brush = tile.getContext('2d')!
    for (let x = -1; x <= 1; x++) {
      for (let y = -1; y <= 1; y++) {
        brush.drawImage(layer, 1 + x * size, 1 + y * size)
      }
    }
    ctx.globalAlpha = s / 255
    const pad = 256 / size
    ctx.drawImage(tile, -pad, -pad, 256 + 2 * pad, 256 + 2 * pad)
    s *= 0.6
  }

  cloudTex = new THREE.CanvasTexture(canvas)
  cloudTex.wrapS = cloudTex.wrapT = THREE.RepeatWrapping
  cloudTex.needsUpdate = true
  return cloudTex
}

/* ── Baked Ground Ambient Occlusion Map ───────────────────────────────────── */

let aoCanvas: HTMLCanvasElement | null = null
let aoCtx: CanvasRenderingContext2D | null = null
let aoTexture: THREE.Texture | null = null
let aoFlushScheduled = false

function ensureGroundAO() {
  if (aoTexture) return aoTexture
  if (typeof document === 'undefined') {
    const white = new Uint8Array([255, 255, 255, 255])
    aoTexture = new THREE.DataTexture(white, 1, 1)
    aoTexture.needsUpdate = true
    return aoTexture
  }
  aoCanvas = document.createElement('canvas')
  aoCanvas.width = aoCanvas.height = 1024
  aoCtx = aoCanvas.getContext('2d')
  if (aoCtx) {
    aoCtx.fillStyle = '#ffffff'
    aoCtx.fillRect(0, 0, 1024, 1024)
  }
  const tex = new THREE.CanvasTexture(aoCanvas)
  tex.flipY = false
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping
  tex.needsUpdate = true
  aoTexture = tex
  return tex
}

export function getGroundAOTexture(): THREE.Texture {
  return ensureGroundAO()
}

export function resetGroundAO() {
  ensureGroundAO()
  if (!aoCtx || !aoCanvas) return
  aoCtx.setTransform(1, 0, 0, 1, 0, 0)
  aoCtx.fillStyle = '#ffffff'
  aoCtx.fillRect(0, 0, aoCanvas.width, aoCanvas.height)
  if (aoTexture) aoTexture.needsUpdate = true
}

function scheduleAOFlush() {
  if (aoFlushScheduled || typeof requestAnimationFrame === 'undefined') {
    if (aoTexture) aoTexture.needsUpdate = true
    return
  }
  aoFlushScheduled = true
  requestAnimationFrame(() => {
    aoFlushScheduled = false
    if (aoTexture) aoTexture.needsUpdate = true
  })
}

/** Stamps a soft radial contact shadow onto the ground AO map at world (x, z). */
export function stampGroundAO(x: number, z: number, radius: number, opacity = 0.55) {
  ensureGroundAO()
  if (!aoCtx || !aoCanvas) return
  const scale = aoCanvas.width / GROUND_AO_SPAN
  const cx = (x + GROUND_AO_SPAN * 0.5) * scale
  const cz = (z + GROUND_AO_SPAN * 0.5) * scale
  const r = Math.max(1.5, radius * scale)
  if (cx + r < 0 || cx - r > aoCanvas.width || cz + r < 0 || cz - r > aoCanvas.height) return

  const g = aoCtx.createRadialGradient(cx, cz, 0, cx, cz, r)
  g.addColorStop(0, `rgba(0,0,0,${opacity})`)
  g.addColorStop(0.42, `rgba(0,0,0,${(opacity * 0.55).toFixed(3)})`)
  g.addColorStop(1, 'rgba(0,0,0,0)')
  aoCtx.fillStyle = g
  aoCtx.fillRect(cx - r, cz - r, r * 2, r * 2)
  scheduleAOFlush()
}

/* ── Photogrammetry Scans & Normal/Albedo Textures (/hollow/*) ────────────── */

export interface HollowBundle {
  textures: {
    dirt: THREE.Texture
    dirtN: THREE.Texture
    mud: THREE.Texture
    mudN: THREE.Texture
    height: THREE.Texture
    bark: THREE.Texture
    barkN: THREE.Texture
    fir: THREE.Texture
    rock: THREE.Texture
    rockN: THREE.Texture
    stump: THREE.Texture
    stumpN: THREE.Texture
    fern: THREE.Texture
    fernN: THREE.Texture
  }
  meshes: {
    rocks: THREE.BufferGeometry[]
    stump: THREE.BufferGeometry
    ferns: THREE.BufferGeometry[]
  }
}

let cachedBundle: HollowBundle | null = null
let bundlePromise: Promise<HollowBundle | null> | null = null
const listeners = new Set<(b: HollowBundle) => void>()

async function loadScanGeometries(base: string, key: string): Promise<THREE.BufferGeometry[]> {
  const [doc, data] = await Promise.all([
    fetch(`${base}${key}.json`).then((r) => r.json() as Promise<ScanDoc>),
    fetch(`${base}${key}.bin`)
      .then((r) => r.arrayBuffer())
      .then((b) => new Uint8Array(b)),
  ])
  return doc.meshes.map((mesh: ScanMeshDef) => {
    const { positions, normals, uvs } = readMesh(doc, data, mesh)
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    g.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
    g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
    const decodeIndices = (b64: string) =>
      new THREE.BufferAttribute(
        new Uint16Array(Uint8Array.from(atob(b64), (v) => v.charCodeAt(0)).buffer),
        1,
      )
    g.setIndex(decodeIndices(mesh.near))
    g.computeBoundingSphere()
    return g
  })
}

export function loadHollowBundle(base = '/hollow/'): Promise<HollowBundle | null> {
  if (cachedBundle) return Promise.resolve(cachedBundle)
  if (typeof window === 'undefined' || typeof fetch === 'undefined') return Promise.resolve(null)
  if (bundlePromise) return bundlePromise

  const loader = new THREE.TextureLoader()
  const texDefs: [keyof HollowBundle['textures'], string, boolean][] = [
    ['dirt', 'dirt', true],
    ['dirtN', 'dirt-n', false],
    ['mud', 'mud', true],
    ['mudN', 'mud-n', false],
    ['height', 'height', false],
    ['bark', 'bark', true],
    ['barkN', 'bark-n', false],
    ['fir', 'fir', true],
    ['rock', 'rock', true],
    ['rockN', 'rock-n', false],
    ['stump', 'stump', true],
    ['stumpN', 'stump-n', false],
    ['fern', 'fern', true],
    ['fernN', 'fern-n', false],
  ]

  bundlePromise = (async () => {
    try {
      const [rocks, stumps, ferns, loadedTextures] = await Promise.all([
        loadScanGeometries(base, 'rock'),
        loadScanGeometries(base, 'stump'),
        loadScanGeometries(base, 'fern'),
        Promise.all(
          texDefs.map(async ([prop, file, srgb]) => {
            const t = await loader.loadAsync(`${base}${file}.webp`)
            t.flipY = !/^(rock|stump|fern)/.test(file)
            t.wrapS = t.wrapT = THREE.RepeatWrapping
            t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
            t.anisotropy = file === 'mud' || file === 'dirt' || file === 'bark' ? 4 : 2
            t.needsUpdate = true
            return [prop, t] as const
          }),
        ),
      ])

      const textures = Object.fromEntries(loadedTextures) as HollowBundle['textures']
      cachedBundle = {
        textures,
        meshes: {
          rocks,
          stump: stumps[0],
          ferns,
        },
      }
      listeners.forEach((fn) => fn(cachedBundle!))
      return cachedBundle
    } catch {
      return null
    }
  })()

  return bundlePromise
}

export function getHollowBundle(): HollowBundle | null {
  return cachedBundle
}

export function useHollowBundle(): HollowBundle | null {
  const [bundle, setBundle] = useState<HollowBundle | null>(() => cachedBundle)
  useEffect(() => {
    if (cachedBundle) {
      setBundle(cachedBundle)
      return
    }
    const onReady = (b: HollowBundle) => setBundle(b)
    listeners.add(onReady)
    void loadHollowBundle()
    return () => {
      listeners.delete(onReady)
    }
  }, [])
  return bundle
}

/* ── Procedural Multi-Limb Hardwood Trunk, Botanical Leaf Atlas & Spruce ──── */

export interface BotanicalLeafAtlas {
  map: THREE.Texture
  normalMap: THREE.Texture
}

let cachedLeafAtlas: BotanicalLeafAtlas | null = null
let hardwoodVariants: { trunk: THREE.BufferGeometry; foliage: THREE.BufferGeometry }[] | null = null
let spruceVariants: { trunk: THREE.BufferGeometry; needles: THREE.BufferGeometry }[] | null = null
let hollowTuftGeo: THREE.BufferGeometry | null = null

/**
 * Procedural 512x512 alpha-cutout botanical leaf-spray atlas + tangent-space
 * normal map. Painted in neutral bright tones so per-instance canopyPalette
 * colors drive autumn crimson/amber or moonlit pine/emerald cleanly.
 */
export function getBotanicalLeafAtlas(): BotanicalLeafAtlas {
  if (cachedLeafAtlas) return cachedLeafAtlas
  if (typeof document === 'undefined') {
    const tex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)
    tex.needsUpdate = true
    const nrm = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1)
    nrm.needsUpdate = true
    cachedLeafAtlas = { map: tex, normalMap: nrm }
    return cachedLeafAtlas
  }

  const size = 512
  const half = size / 2
  const colorCanvas = document.createElement('canvas')
  colorCanvas.width = size
  colorCanvas.height = size
  const ctx = colorCanvas.getContext('2d')!

  const hCanvas = document.createElement('canvas')
  hCanvas.width = size
  hCanvas.height = size
  const hctx = hCanvas.getContext('2d')!
  hctx.fillStyle = '#000'
  hctx.fillRect(0, 0, size, size)

  const rand = mulberry32(9417)

  const drawLeaf = (
    c: CanvasRenderingContext2D,
    hc: CanvasRenderingContext2D,
    x: number,
    y: number,
    ang: number,
    len: number,
    wid: number,
    tone: number,
  ) => {
    const shade = Math.round(196 + tone * 54)
    const greenTint = Math.round(194 + tone * 52)
    const blueTint = Math.round(182 + tone * 46)
    const hVal = Math.round(135 + tone * 110)

    for (const [target, isHeight] of [
      [c, false],
      [hc, true],
    ] as const) {
      target.save()
      target.translate(x, y)
      target.rotate(ang)

      target.beginPath()
      target.moveTo(0, 0)
      target.bezierCurveTo(wid * 0.68, -len * 0.24, wid * 0.92, -len * 0.66, 0, -len)
      target.bezierCurveTo(-wid * 0.92, -len * 0.66, -wid * 0.68, -len * 0.24, 0, 0)
      target.closePath()
      if (isHeight) {
        target.fillStyle = `rgb(${hVal},${hVal},${hVal})`
      } else {
        const g = target.createLinearGradient(0, 0, 0, -len)
        g.addColorStop(0, `rgb(${Math.max(120, shade - 30)},${Math.max(118, greenTint - 32)},${Math.max(112, blueTint - 32)})`)
        g.addColorStop(0.55, `rgb(${shade},${greenTint},${blueTint})`)
        g.addColorStop(1, `rgb(${Math.min(255, shade + 12)},${Math.min(255, greenTint + 10)},${Math.min(255, blueTint + 6)})`)
        target.fillStyle = g
      }
      target.fill()

      // Midrib & secondary veins for 2030 surface micro-relief
      target.beginPath()
      target.moveTo(0, -1)
      target.lineTo(0, -len * 0.9)
      target.lineWidth = Math.max(1, wid * 0.08)
      target.strokeStyle = isHeight ? 'rgb(255,255,255)' : `rgba(255,255,248,0.42)`
      target.stroke()
      for (let v = 0.28; v < 0.82; v += 0.2) {
        target.beginPath()
        target.moveTo(0, -len * v)
        target.lineTo(wid * 0.42 * (1 - v * 0.5), -len * (v + 0.14))
        target.moveTo(0, -len * v)
        target.lineTo(-wid * 0.42 * (1 - v * 0.5), -len * (v + 0.14))
        target.lineWidth = 0.9
        target.stroke()
      }
      target.restore()
    }
  }

  // Paint 4 varied botanical branch-and-leaf sprays in a 2x2 atlas
  for (let qy = 0; qy < 2; qy++) {
    for (let qx = 0; qx < 2; qx++) {
      const ox = qx * half
      const oy = qy * half
      const cx = ox + half * 0.5
      const cy = oy + half * 0.92

      // Central woody twig + side shoots
      for (const [target, isHeight] of [
        [ctx, false],
        [hctx, true],
      ] as const) {
        target.strokeStyle = isHeight ? 'rgb(160,160,160)' : 'rgb(108,88,72)'
        target.lineCap = 'round'
        target.lineWidth = 4.2
        target.beginPath()
        target.moveTo(cx, cy)
        target.quadraticCurveTo(cx + (rand() - 0.5) * 28, oy + half * 0.52, cx + (rand() - 0.5) * 16, oy + half * 0.16)
        target.stroke()
      }

      // 28 overlapping serrated/pointed leaves fanning out organically
      for (let i = 0; i < 28; i++) {
        const branchT = 0.16 + (i / 27) * 0.78
        const bx = cx + Math.sin(branchT * 4.2 + qx * 1.4) * 24 + (rand() - 0.5) * 44
        const by = cy - branchT * half * 0.78 + (rand() - 0.5) * 26
        const side = i % 2 === 0 ? 1 : -1
        const angle = side * (0.28 + rand() * 0.95) + (rand() - 0.5) * 0.3
        const len = 34 + rand() * 28
        const wid = 16 + rand() * 14
        drawLeaf(ctx, hctx, bx, by, angle, len, wid, rand())
      }
    }
  }

  // Convert height canvas into a crisp tangent-space normal map
  const hData = hctx.getImageData(0, 0, size, size).data
  const nCanvas = document.createElement('canvas')
  nCanvas.width = size
  nCanvas.height = size
  const nctx = nCanvas.getContext('2d')!
  const nImg = nctx.createImageData(size, size)
  const strength = 2.6
  for (let y = 0; y < size; y++) {
    const ym = Math.max(0, y - 1)
    const yp = Math.min(size - 1, y + 1)
    for (let x = 0; x < size; x++) {
      const xm = Math.max(0, x - 1)
      const xp = Math.min(size - 1, x + 1)
      const hl = hData[(y * size + xm) * 4] / 255
      const hr = hData[(y * size + xp) * 4] / 255
      const hu = hData[(ym * size + x) * 4] / 255
      const hd = hData[(yp * size + x) * 4] / 255
      let nx = (hl - hr) * strength
      let ny = (hu - hd) * strength
      let nz = 1.0
      const inv = 1 / Math.hypot(nx, ny, nz)
      nx *= inv
      ny *= inv
      nz *= inv
      const idx = (y * size + x) * 4
      nImg.data[idx] = Math.round((nx * 0.5 + 0.5) * 255)
      nImg.data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255)
      nImg.data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255)
      nImg.data[idx + 3] = 255
    }
  }
  nctx.putImageData(nImg, 0, 0)

  const map = new THREE.CanvasTexture(colorCanvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 4
  map.needsUpdate = true

  const normalMap = new THREE.CanvasTexture(nCanvas)
  normalMap.colorSpace = THREE.NoColorSpace
  normalMap.anisotropy = 4
  normalMap.needsUpdate = true

  cachedLeafAtlas = { map, normalMap }
  return cachedLeafAtlas
}

const LEAF_QUADS: readonly [number, number, number, number][] = [
  [0.02, 0.48, 0.02, 0.48],
  [0.52, 0.98, 0.02, 0.48],
  [0.02, 0.48, 0.52, 0.98],
  [0.52, 0.98, 0.52, 0.98],
]

function addCrossedSpray(
  foliage: Geometry,
  center: THREE.Vector3,
  radius: number,
  yaw: number,
  pitch: number,
  quadrant: number,
) {
  const [u0, u1, v0, v1] = LEAF_QUADS[quadrant % LEAF_QUADS.length]
  const cosY = Math.cos(yaw)
  const sinY = Math.sin(yaw)
  const cosP = Math.cos(pitch)
  const sinP = Math.sin(pitch)

  const tx = (lx: number, ly: number, lz: number) => {
    const py = ly * cosP - lz * sinP
    const pz = ly * sinP + lz * cosP
    return V(
      center.x + lx * cosY + pz * sinY,
      center.y + py,
      center.z - lx * sinY + pz * cosY,
    )
  }

  // Two crossed & gently arched leaf cards so crown looks volumetric from every angle
  const baseA = foliage.xyz.length / 3
  foliage.point(tx(-radius, -radius * 0.45, -radius * 0.14), u0, v0)
  foliage.point(tx(radius, -radius * 0.45, radius * 0.14), u1, v0)
  foliage.point(tx(radius * 0.92, radius * 0.72, -radius * 0.24), u1, v1)
  foliage.point(tx(-radius * 0.92, radius * 0.72, radius * 0.24), u0, v1)
  foliage.quad(baseA, baseA + 1, baseA + 2, baseA + 3)

  const baseB = foliage.xyz.length / 3
  foliage.point(tx(-radius * 0.18, -radius * 0.35, -radius), u0, v0)
  foliage.point(tx(radius * 0.18, -radius * 0.35, radius), u1, v0)
  foliage.point(tx(radius * 0.28, radius * 0.78, radius * 0.88), u1, v1)
  foliage.point(tx(-radius * 0.28, radius * 0.78, -radius * 0.88), u0, v1)
  foliage.quad(baseB, baseB + 1, baseB + 2, baseB + 3)
}

/**
 * Unit-normalised 2030 multi-limb furrowed-bark hardwood trees + 3D layered
 * botanical leaf-spray crowns (3 distinct procedural silhouettes).
 */
export function getBotanicalHardwoodGeometries(
  variant = 0,
): { trunk: THREE.BufferGeometry; foliage: THREE.BufferGeometry } {
  if (!hardwoodVariants) {
    hardwoodVariants = [0, 1, 2].map((idx) => {
      const bark = new Geometry()
      const foliage = new Geometry()
      const rand = mulberry32(4409 + idx * 997)

      const curveA = 0.09 * (idx === 1 ? -1 : 1)
      const curveB = 0.06 * (idx === 2 ? -1 : 1)
      const trunkH = 3.25 + idx * 0.18
      const steps = [0, 0.06, 0.16, 0.32, 0.5, 0.68, 0.84, 1.0]
      const spine = (f: number) =>
        V(
          curveA * Math.sin(f * 3.4 + idx),
          f * trunkH,
          curveB * Math.cos(f * 2.7 - 0.5),
        )
      const width = (f: number) =>
        0.24 * (1 - 0.62 * Math.min(1, f) + 0.65 * Math.exp(-f * 18))
      bark.limb(steps.map(spine), steps.map(width), 12, 1.4, rand())

      // 5 buttress roots gripping the ground
      for (let rIdx = 0; rIdx < 5; rIdx++) {
        const a = (rIdx / 5) * Math.PI * 2 + rand() * 0.35
        const reach = 0.55 + rand() * 0.28
        bark.limb(
          [
            V(Math.cos(a) * 0.16, 0.24, Math.sin(a) * 0.16),
            V(Math.cos(a + 0.08) * 0.36, 0.08, Math.sin(a + 0.08) * 0.36),
            V(Math.cos(a + 0.15) * reach, -0.05, Math.sin(a + 0.15) * reach),
          ],
          [0.14, 0.09, 0.02],
          6,
          0.4,
          rand(),
        )
      }

      // 6 primary limbs forking into secondary twigs and layered leaf-spray clusters
      const crownCenters: { pt: THREE.Vector3; rad: number }[] = []
      for (let b = 0; b < 6; b++) {
        const f = 0.62 + (b / 5) * 0.36
        const angle = b * 2.39996 + idx * 1.1 + rand() * 0.3
        const start = spine(f)
        const reach = 1.35 + (b % 3) * 0.32 + rand() * 0.3
        const rise = 0.85 + (b / 5) * 0.85 + rand() * 0.3
        const mid = start
          .clone()
          .add(V(Math.cos(angle) * reach * 0.52, rise * 0.45, Math.sin(angle) * reach * 0.52))
        const tip = start
          .clone()
          .add(V(Math.cos(angle + 0.15) * reach, rise, Math.sin(angle + 0.15) * reach))
        bark.limb([start, mid, tip], [0.12, 0.075, 0.028], 7, 0.65, rand())
        crownCenters.push({ pt: tip, rad: 0.72 + rand() * 0.24 })

        // Two forked sub-twigs per bough
        for (const side of [-1, 1]) {
          const subAngle = angle + side * (0.45 + rand() * 0.35)
          const subReach = reach * (0.48 + rand() * 0.2)
          const subTip = mid
            .clone()
            .add(V(Math.cos(subAngle) * subReach, 0.38 + rand() * 0.35, Math.sin(subAngle) * subReach))
          bark.limb([mid, subTip], [0.065, 0.018], 5, 0.35, rand())
          crownCenters.push({ pt: subTip, rad: 0.64 + rand() * 0.22 })
        }
      }

      // Upper apex leader bough
      const top = spine(1.0)
      const apex = top.clone().add(V((rand() - 0.5) * 0.35, 1.35, (rand() - 0.5) * 0.35))
      bark.limb([top, apex], [0.1, 0.022], 7, 0.4, rand())
      crownCenters.push({ pt: apex, rad: 0.82 })
      crownCenters.push({ pt: top.clone().lerp(apex, 0.5), rad: 0.78 })

      // Populate crossed & pitched botanical leaf-spray clusters around every bough crown
      crownCenters.forEach((c, ci) => {
        const sprays = ci >= crownCenters.length - 2 ? 5 : 3
        for (let k = 0; k < sprays; k++) {
          const a = (k / sprays) * Math.PI * 2 + rand() * 0.9
          const offR = k === 0 ? 0 : c.rad * (0.35 + rand() * 0.4)
          const pt = c.pt
            .clone()
            .add(V(Math.cos(a) * offR, (rand() - 0.35) * c.rad * 0.45, Math.sin(a) * offR))
          addCrossedSpray(
            foliage,
            pt,
            c.rad * (0.68 + rand() * 0.28),
            rand() * Math.PI * 2,
            (rand() - 0.5) * 0.7,
            ci * 3 + k,
          )
        }
      })

      const tGeo = bark.finish()
      tGeo.computeBoundingSphere()
      const fGeo = foliage.finish()
      fGeo.computeBoundingSphere()
      return { trunk: tGeo, foliage: fGeo }
    })
  }
  return hardwoodVariants[((variant % 3) + 3) % 3]
}

export function getHardwoodTrunkGeometry(): THREE.BufferGeometry {
  return getBotanicalHardwoodGeometries(0).trunk
}

export function getHollowSpruceGeometries(
  variant = 0,
): {
  trunk: THREE.BufferGeometry
  needles: THREE.BufferGeometry
} {
  if (!spruceVariants) {
    spruceVariants = [0, 1].map((idx) => {
      const [trunk, needles] = spruce(true, idx === 1)
      // Normalize base height around ~5.4m matching hardwood scale cleanly
      trunk.scale(0.9, 0.9, 0.9)
      needles?.scale(0.9, 0.9, 0.9)
      trunk.computeBoundingSphere()
      if (needles) needles.computeBoundingSphere()
      return { trunk, needles: needles ?? new THREE.BufferGeometry() }
    })
  }
  return spruceVariants[variant % spruceVariants.length]
}

export function getHollowTuftGeometry(): THREE.BufferGeometry {
  if (hollowTuftGeo) return hollowTuftGeo
  const built = tuft()
  built.computeBoundingSphere()
  hollowTuftGeo = built
  return built
}
