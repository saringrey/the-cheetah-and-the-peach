import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { useFrame, useThree } from '@react-three/fiber'
import { geo, glow, roundedBoxGeometry, storybook } from '../../utils/assets'
import { useHollowBundle } from '../../systems/environment/hollowAssets'
import { mulberry32 } from '../../utils/math'
import { gusts } from '../../hollow/storm'
import { puffTexture } from './toast'
import { BOOKSHELF, CHAIR, COFFEE_TABLE, DOOR, FIRE, ISLAND, ROOM, TREE, WINDOW } from './layout'

type Vec3 = [number, number, number]
type Piece = [at: Vec3, size: Vec3, colour: string, turn?: Vec3]

/** Many painted pieces in one draw call. */
function Pieces({ of, shape = 'box', cast = true }: { of: Piece[]; shape?: 'box' | 'soft' | 'can' | 'ball'; cast?: boolean }) {
  const ref = useRef<THREE.InstancedMesh>(null)
  const geometry = { box: geo.box, soft: () => geo.softBox(0.22), can: () => geo.cylinder(18), ball: () => geo.sphere(18) }[shape]()
  const material = useMemo(() => storybook({ color: '#ffffff', roughness: 0.92, rim: 0.035, gradient: 0.12, gradientColor: '#4a3a3c' }), [])
  useLayoutEffect(() => {
    const target = ref.current!
    const o = new THREE.Object3D()
    const c = new THREE.Color()
    of.forEach(([at, size, colour, turn], i) => {
      o.position.set(...at)
      o.scale.set(...size)
      o.rotation.set(...(turn ?? [0, 0, 0]))
      o.updateMatrix()
      target.setMatrixAt(i, o.matrix)
      target.setColorAt(i, c.set(colour))
    })
    target.instanceMatrix.needsUpdate = true
    if (target.instanceColor) target.instanceColor.needsUpdate = true
    target.computeBoundingSphere()
  }, [of])
  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, of.length]}
      geometry={geometry}
      material={material}
      castShadow={cast}
      receiveShadow
    />
  )
}

const shade = (rand: () => number, from: string, to: string) =>
  `#${new THREE.Color(from).lerp(new THREE.Color(to), rand()).getHexString()}`

function addVertexColor(geoIn: THREE.BufferGeometry, hex: string) {
  const g = geoIn.index ? geoIn.toNonIndexed() : geoIn
  for (const name of Object.keys(g.attributes)) {
    if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name)
  }
  const count = g.attributes.position.count
  const col = new THREE.Color(hex)
  const arr = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    arr[i * 3] = col.r
    arr[i * 3 + 1] = col.g
    arr[i * 3 + 2] = col.b
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3))
  return g
}

/**
 * A wall and what hangs on it, drawn only while the camera is on the room side.
 * South wall uses a separate upper-log cull so the solid closed door never vanishes.
 */
function Wall({ side, children }: { side: 'north' | 'south' | 'west' | 'east'; children: ReactNode }) {
  const ref = useRef<THREE.Group>(null)
  const camera = useThree((s) => s.camera)
  useFrame(() => {
    if (side === 'south') return
    const { x, z } = camera.position
    ref.current!.visible = { north: z > -ROOM.z + 0.1, west: x > -ROOM.x - 0.15, east: x < ROOM.x - 0.1 }[side]
  })
  const place = {
    north: { position: [0, 0, -ROOM.z] as Vec3, turn: 0 },
    south: { position: [0, 0, ROOM.z] as Vec3, turn: Math.PI },
    west: { position: [-ROOM.x, 0, 0] as Vec3, turn: Math.PI / 2 },
    east: { position: [ROOM.x, 0, 0] as Vec3, turn: -Math.PI / 2 },
  }[side]
  return (
    <group ref={ref} position={place.position} rotation={[0, place.turn, 0]}>
      {children}
    </group>
  )
}

interface Opening { from: number; to: number; low: number; high: number }
const LOG = 0.25

/**
 * Stacked horizontal cedar logs with world-proportional UV tiling for bark.webp + bark-n.webp.
 * Optionally splits upper logs (`y > splitBelow`) so the south doorway & lower wall stay solid
 * even when the camera pulls outside the south wall plane.
 */
function Logs({
  length,
  openings = [],
  seed,
  barkMat,
  splitBelow,
}: {
  length: number
  openings?: Opening[]
  seed: number
  barkMat: THREE.Material
  splitBelow?: number
}) {
  const camera = useThree((s) => s.camera)
  const upperRef = useRef<THREE.Group>(null)

  const { lowerGeo, upperGeo, fillLower, fillUpper } = useMemo(() => {
    const rand = mulberry32(seed)
    const lowerParts: THREE.BufferGeometry[] = []
    const upperParts: THREE.BufferGeometry[] = []
    const fillL: Piece[] = []
    const fillU: Piece[] = []

    const row = (y: number, h: number, put: (from: number, to: number) => void) => {
      let spans: [number, number][] = [[-length / 2, length / 2]]
      for (const o of openings) {
        if (y + h / 2 <= o.low + 0.02 || y - h / 2 >= o.high - 0.02) continue
        spans = spans
          .flatMap(([a, b]) => [[a, Math.min(b, o.from)], [Math.max(a, o.to), b]] as [number, number][])
          .filter(([a, b]) => b - a > 0.01)
      }
      spans.forEach(([a, b]) => put(a, b))
    }

    for (let y = LOG / 2; y < ROOM.height; y += LOG) {
      const colour = shade(rand, '#b98254', '#da9f6b')
      const isUpper = splitBelow !== undefined && y > splitBelow
      row(y, LOG, (a, b) => {
        const span = b - a
        const g = new THREE.CylinderGeometry(LOG * 0.52, LOG * 0.52, span, 14, 1, true)
        const uv = g.attributes.uv as THREE.BufferAttribute
        const shiftU = rand()
        const shiftV = rand() * 3
        for (let i = 0; i < uv.count; i++) {
          uv.setXY(i, uv.getX(i) * 1.45 + shiftU, uv.getY(i) * (span / 1.35) + shiftV)
        }
        g.rotateZ(Math.PI / 2)
        g.translate((a + b) / 2, y, -0.02)
        const colored = addVertexColor(g, colour)
        if (isUpper) upperParts.push(colored)
        else lowerParts.push(colored)
        const f: Piece = [[(a + b) / 2, y, -0.06], [span, LOG + 0.01, 0.1], '#513b2b']
        if (isUpper) fillU.push(f)
        else fillL.push(f)
      })
    }

    return {
      lowerGeo: lowerParts.length ? mergeGeometries(lowerParts) : null,
      upperGeo: upperParts.length ? mergeGeometries(upperParts) : null,
      fillLower: fillL,
      fillUpper: fillU,
    }
  }, [length, openings, seed, splitBelow])

  useLayoutEffect(
    () => () => {
      lowerGeo?.dispose()
      upperGeo?.dispose()
    },
    [lowerGeo, upperGeo],
  )

  useFrame(() => {
    if (splitBelow === undefined || !upperRef.current) return
    // Only hide upper south logs when the camera has moved outside the south wall plane.
    upperRef.current.visible = camera.position.z < ROOM.z - 0.08
  })

  return (
    <>
      {lowerGeo ? <mesh geometry={lowerGeo} material={barkMat} receiveShadow /> : null}
      {fillLower.length ? <Pieces of={fillLower} cast={false} /> : null}
      {upperGeo || fillUpper.length ? (
        <group ref={upperRef}>
          {upperGeo ? <mesh geometry={upperGeo} material={barkMat} receiveShadow /> : null}
          {fillUpper.length ? <Pieces of={fillUpper} cast={false} /> : null}
        </group>
      ) : null}
    </>
  )
}

// ── procedural wood floor & woven rug textures ─────────────────────────────
function makeFloorTextures() {
  if (typeof document === 'undefined') return null
  const w = 1024
  const h = 1024
  const albedo = document.createElement('canvas')
  albedo.width = w
  albedo.height = h
  const ctx = albedo.getContext('2d')!

  const bump = document.createElement('canvas')
  bump.width = w
  bump.height = h
  const btx = bump.getContext('2d')!

  const rand = mulberry32(411)
  const rows = 8
  const rowH = h / rows
  const shades = ['#7a5131', '#885c38', '#6f482b', '#93653f', '#7e5534']

  for (let r = 0; r < rows; r++) {
    const y0 = r * rowH
    const split = (0.22 + rand() * 0.58) * w
    const segs: [number, number][] = [
      [0, split],
      [split, w],
    ]
    for (const [x0, x1] of segs) {
      const base = shades[Math.floor(rand() * shades.length)]
      ctx.fillStyle = base
      ctx.fillRect(x0, y0, x1 - x0, rowH)

      btx.fillStyle = '#a8a8a8'
      btx.fillRect(x0, y0, x1 - x0, rowH)

      // Wood grain streaks
      for (let g = 0; g < 22; g++) {
        const gy = y0 + rand() * rowH
        const alpha = 0.04 + rand() * 0.09
        ctx.strokeStyle = rand() > 0.5 ? `rgba(38, 22, 10, ${alpha})` : `rgba(210, 155, 102, ${alpha * 0.85})`
        ctx.lineWidth = 1 + rand() * 2.4
        ctx.beginPath()
        ctx.moveTo(x0, gy)
        ctx.bezierCurveTo(
          x0 + (x1 - x0) * 0.35,
          gy + (rand() - 0.5) * 8,
          x0 + (x1 - x0) * 0.65,
          gy + (rand() - 0.5) * 8,
          x1,
          gy + (rand() - 0.5) * 4,
        )
        ctx.stroke()

        btx.strokeStyle = `rgba(125, 125, 125, ${alpha * 1.4})`
        btx.lineWidth = 1.2
        btx.beginPath()
        btx.moveTo(x0, gy)
        btx.lineTo(x1, gy)
        btx.stroke()
      }

      // Plank seams
      ctx.strokeStyle = '#332013'
      ctx.lineWidth = 3
      ctx.strokeRect(x0, y0, x1 - x0, rowH)
      btx.strokeStyle = '#242424'
      btx.lineWidth = 4
      btx.strokeRect(x0, y0, x1 - x0, rowH)
    }
  }

  const map = new THREE.CanvasTexture(albedo)
  map.colorSpace = THREE.SRGBColorSpace
  map.wrapS = map.wrapT = THREE.RepeatWrapping
  map.repeat.set(3.4, 2.9)
  map.anisotropy = 4

  const bumpMap = new THREE.CanvasTexture(bump)
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping
  bumpMap.repeat.set(3.4, 2.9)
  return { map, bumpMap }
}

function makeRugTexture() {
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas')
  c.width = 512
  c.height = 512
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#7b352d'
  ctx.fillRect(0, 0, 512, 512)

  // Warm woven cream & cedar borders
  ctx.strokeStyle = '#d8c19a'
  ctx.lineWidth = 24
  ctx.strokeRect(28, 28, 456, 456)
  ctx.strokeStyle = '#536c63'
  ctx.lineWidth = 10
  ctx.strokeRect(52, 52, 408, 408)
  ctx.fillStyle = '#924438'
  ctx.fillRect(68, 68, 376, 376)

  // Diamond Nordic weave motif
  ctx.strokeStyle = 'rgba(235, 214, 178, 0.72)'
  ctx.lineWidth = 5
  for (let gx = 106; gx <= 406; gx += 75) {
    for (let gy = 106; gy <= 406; gy += 75) {
      ctx.beginPath()
      ctx.moveTo(gx, gy - 26)
      ctx.lineTo(gx + 26, gy)
      ctx.lineTo(gx, gy + 26)
      ctx.lineTo(gx - 26, gy)
      ctx.closePath()
      ctx.stroke()
    }
  }

  // Subtle wool weft threads
  const rand = mulberry32(99)
  for (let y = 0; y < 512; y += 3) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255, 240, 215, 0.05)' : 'rgba(20, 8, 6, 0.06)'
    ctx.fillRect(0, y, 512, 1.5)
  }

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

function makeStockingTagTexture(label: string, accent: string) {
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas')
  c.width = 256
  c.height = 128
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#efe3cc'
  ctx.fillRect(0, 0, 256, 128)

  // Ribbed knit stripes
  for (let x = 0; x < 256; x += 8) {
    ctx.fillStyle = x % 16 === 0 ? 'rgba(170, 148, 120, 0.2)' : 'rgba(255, 250, 240, 0.2)'
    ctx.fillRect(x, 0, 4, 128)
  }
  ctx.strokeStyle = accent
  ctx.lineWidth = 6
  ctx.strokeRect(8, 8, 240, 112)

  ctx.fillStyle = '#2d1c16'
  ctx.font = 'italic 700 54px Georgia, "Times New Roman", serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(label, 128, 68)

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

function makePaintingTexture(kind: 'mountain' | 'autumn' | 'botanical' | 'cabin') {
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas')
  c.width = 256
  c.height = 192
  const ctx = c.getContext('2d')!

  if (kind === 'mountain') {
    const sky = ctx.createLinearGradient(0, 0, 0, 128)
    sky.addColorStop(0, '#2c3556')
    sky.addColorStop(0.55, '#a25b52')
    sky.addColorStop(1, '#e8a864')
    ctx.fillStyle = sky
    ctx.fillRect(0, 0, 256, 192)
    // Layered mountain ridges
    ctx.fillStyle = '#4b3b52'
    ctx.beginPath()
    ctx.moveTo(0, 130)
    ctx.lineTo(58, 68)
    ctx.lineTo(118, 108)
    ctx.lineTo(182, 54)
    ctx.lineTo(256, 116)
    ctx.lineTo(256, 192)
    ctx.lineTo(0, 192)
    ctx.closePath()
    ctx.fill()
    ctx.fillStyle = '#24232c'
    ctx.beginPath()
    ctx.moveTo(0, 148)
    ctx.lineTo(74, 112)
    ctx.lineTo(148, 134)
    ctx.lineTo(220, 98)
    ctx.lineTo(256, 138)
    ctx.lineTo(256, 192)
    ctx.lineTo(0, 192)
    ctx.closePath()
    ctx.fill()
    // Warm sunlit lake reflection
    ctx.fillStyle = '#d99a5b'
    ctx.fillRect(72, 152, 110, 18)
  } else if (kind === 'autumn') {
    const sky = ctx.createLinearGradient(0, 0, 0, 120)
    sky.addColorStop(0, '#6c8aa6')
    sky.addColorStop(1, '#e8bc84')
    ctx.fillStyle = sky
    ctx.fillRect(0, 0, 256, 192)
    ctx.fillStyle = '#5e4b2b'
    ctx.fillRect(0, 120, 256, 72)
    // Winding creek
    ctx.fillStyle = '#496a84'
    ctx.beginPath()
    ctx.moveTo(110, 120)
    ctx.quadraticCurveTo(160, 150, 95, 192)
    ctx.lineTo(145, 192)
    ctx.quadraticCurveTo(190, 150, 132, 120)
    ctx.closePath()
    ctx.fill()
    // Maple & birch canopies
    const blobs: [number, number, number, string][] = [
      [44, 92, 34, '#b84324'],
      [78, 82, 30, '#da7b26'],
      [196, 86, 38, '#cc5528'],
      [226, 102, 28, '#e3a634'],
      [152, 98, 22, '#9c3120'],
    ]
    for (const [bx, by, br, col] of blobs) {
      ctx.fillStyle = col
      ctx.beginPath()
      ctx.arc(bx, by, br, 0, Math.PI * 2)
      ctx.fill()
    }
  } else if (kind === 'botanical') {
    ctx.fillStyle = '#ece2cf'
    ctx.fillRect(0, 0, 256, 192)
    ctx.strokeStyle = '#3e563f'
    ctx.lineWidth = 4
    ctx.beginPath()
    ctx.moveTo(128, 168)
    ctx.quadraticCurveTo(124, 100, 132, 28)
    ctx.stroke()
    for (let i = 0; i < 6; i++) {
      const y = 44 + i * 20
      const side = i % 2 === 0 ? -1 : 1
      ctx.fillStyle = i % 3 === 0 ? '#4e6b4a' : '#39523b'
      ctx.beginPath()
      ctx.ellipse(128 + side * 22, y, 22, 8, side * 0.45, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.fillStyle = '#9c322c'
    for (const [rx, ry] of [[118, 96], [139, 82], [122, 62]]) {
      ctx.beginPath()
      ctx.arc(rx, ry, 5, 0, Math.PI * 2)
      ctx.fill()
    }
  } else {
    ctx.fillStyle = '#1d273c'
    ctx.fillRect(0, 0, 256, 192)
    ctx.fillStyle = '#cfd9e8'
    ctx.fillRect(0, 134, 256, 58)
    ctx.fillStyle = '#6c4429'
    ctx.fillRect(88, 96, 80, 48)
    ctx.fillStyle = '#dce5f0'
    ctx.beginPath()
    ctx.moveTo(76, 98)
    ctx.lineTo(128, 60)
    ctx.lineTo(180, 98)
    ctx.closePath()
    ctx.fill()
    ctx.fillStyle = '#ffbe66'
    ctx.fillRect(114, 112, 20, 18)
  }

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

function makeClockFaceTexture() {
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas')
  c.width = 256
  c.height = 256
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#f2e6cf'
  ctx.beginPath()
  ctx.arc(128, 128, 122, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = '#3b291c'
  ctx.lineWidth = 6
  ctx.stroke()

  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 - Math.PI / 2
    ctx.strokeStyle = '#241810'
    ctx.lineWidth = i % 3 === 0 ? 5 : 3
    ctx.beginPath()
    ctx.moveTo(128 + Math.cos(a) * 90, 128 + Math.sin(a) * 90)
    ctx.lineTo(128 + Math.cos(a) * 108, 128 + Math.sin(a) * 108)
    ctx.stroke()
  }
  // Hour & minute hands
  ctx.lineCap = 'round'
  ctx.strokeStyle = '#1f1510'
  ctx.lineWidth = 6
  ctx.beginPath()
  ctx.moveTo(128, 128)
  ctx.lineTo(94, 92)
  ctx.stroke()
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.moveTo(128, 128)
  ctx.lineTo(184, 86)
  ctx.stroke()
  ctx.fillStyle = '#b4843d'
  ctx.beginPath()
  ctx.arc(128, 128, 7, 0, Math.PI * 2)
  ctx.fill()

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

function makeTapestryTexture() {
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas')
  c.width = 256
  c.height = 320
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#7e332b'
  ctx.fillRect(0, 0, 256, 320)
  ctx.strokeStyle = '#e0caa4'
  ctx.lineWidth = 10
  ctx.strokeRect(18, 18, 220, 284)
  ctx.strokeStyle = '#3f5c4e'
  ctx.lineWidth = 6
  ctx.strokeRect(32, 32, 192, 256)
  for (let row = 0; row < 3; row++) {
    const cy = 84 + row * 76
    ctx.fillStyle = row === 1 ? '#d7a855' : '#e4d0ac'
    ctx.beginPath()
    ctx.moveTo(128, cy - 28)
    ctx.lineTo(170, cy)
    ctx.lineTo(128, cy + 28)
    ctx.lineTo(86, cy)
    ctx.closePath()
    ctx.fill()
  }
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

type PaintingKind = 'mountain' | 'autumn' | 'botanical' | 'cabin'

/** Framed painting or botanical print with mitered timber border and cream mat board. */
function FramedPainting({
  position,
  size,
  kind,
  frameColor = '#56341e',
}: {
  position: Vec3
  size: [number, number]
  kind: PaintingKind
  frameColor?: string
}) {
  const [w, h] = size
  const border = 0.036
  const artTex = useMemo(() => makePaintingTexture(kind), [kind])
  const artMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        map: artTex ?? undefined,
        roughness: 0.72,
      }),
    [artTex],
  )
  const frameMat = useMemo(() => storybook({ color: frameColor, roughness: 0.82, rim: 0.14 }), [frameColor])
  const matteMat = useMemo(() => storybook({ color: '#ede3cf', roughness: 0.94, rim: 0.08 }), [])

  useLayoutEffect(
    () => () => {
      artTex?.dispose()
      artMat.dispose()
    },
    [artTex, artMat],
  )

  return (
    <group position={position}>
      {/* Matte backing board & painted canvas */}
      <mesh geometry={geo.box()} material={matteMat} position={[0, 0, 0.008]} scale={[w - border, h - border, 0.012]} receiveShadow />
      <mesh geometry={geo.plane()} material={artMat} position={[0, 0, 0.016]} scale={[w - border * 2.2, h - border * 2.2, 1]} />
      {/* Mitered perimeter mouldings */}
      <mesh geometry={geo.box()} material={frameMat} position={[0, h / 2 - border / 2, 0.014]} scale={[w, border, 0.026]} castShadow />
      <mesh geometry={geo.box()} material={frameMat} position={[0, -h / 2 + border / 2, 0.014]} scale={[w, border, 0.026]} castShadow />
      <mesh geometry={geo.box()} material={frameMat} position={[-w / 2 + border / 2, 0, 0.014]} scale={[border, h - border * 2, 0.026]} castShadow />
      <mesh geometry={geo.box()} material={frameMat} position={[w / 2 - border / 2, 0, 0.014]} scale={[border, h - border * 2, 0.026]} castShadow />
    </group>
  )
}

/** Wrought-iron kitchen peg rail hanging copper cookware, cast-iron skillet, utensils, and linen towel. */
function KitchenPotRack({ position }: { position: Vec3 }) {
  const mats = useMemo(
    () => ({
      wood: storybook({ color: '#613c24', roughness: 0.86, rim: 0.14 }),
      iron: storybook({ color: '#272629', roughness: 0.48, metalness: 0.55, rim: 0.2 }),
      copper: storybook({ color: '#c46c3e', roughness: 0.34, metalness: 0.58, rim: 0.28 }),
      brass: storybook({ color: '#cda24e', roughness: 0.34, metalness: 0.52, rim: 0.25 }),
      handleWood: storybook({ color: '#9c6b3a', roughness: 0.84, rim: 0.12 }),
      towelRed: storybook({ color: '#9f3b34', roughness: 0.96, rim: 0.14 }),
      towelCream: storybook({ color: '#e6d8c0', roughness: 0.96, rim: 0.12 }),
    }),
    [],
  )

  return (
    <group position={position}>
      {/* Timber rail & iron hanging rod */}
      <mesh geometry={geo.box()} material={mats.wood} position={[0, 0.02, 0.01]} scale={[1.08, 0.075, 0.024]} castShadow />
      <mesh geometry={geo.cylinder(8)} material={mats.iron} position={[0, -0.01, 0.042]} rotation={[0, 0, Math.PI / 2]} scale={[0.016, 1.0, 0.016]} castShadow />
      {[-0.44, 0.44].map((bx) => (
        <mesh key={bx} geometry={geo.box()} material={mats.iron} position={[bx, -0.005, 0.028]} scale={[0.022, 0.024, 0.036]} />
      ))}
      {[-0.4, -0.2, 0, 0.2, 0.4].map((hx) => (
        <mesh key={hx} geometry={geo.cylinder(6)} material={mats.iron} position={[hx, -0.025, 0.045]} scale={[0.008, 0.035, 0.008]} />
      ))}

      {/* Hook 1: Copper skillet */}
      <group position={[-0.4, -0.05, 0.052]}>
        <mesh geometry={geo.box()} material={mats.iron} position={[0, -0.1, 0]} scale={[0.016, 0.2, 0.01]} castShadow />
        <mesh geometry={geo.cylinder(18)} material={mats.copper} position={[0, -0.27, 0.008]} rotation={[Math.PI / 2, 0, 0]} scale={[0.24, 0.036, 0.24]} castShadow />
        <mesh geometry={geo.cylinder(16)} material={mats.iron} position={[0, -0.27, 0.024]} rotation={[Math.PI / 2, 0, 0]} scale={[0.205, 0.01, 0.205]} />
      </group>

      {/* Hook 2: Wooden spoon & iron ladle */}
      <group position={[-0.2, -0.04, 0.052]}>
        <mesh geometry={geo.cylinder(6)} material={mats.handleWood} position={[-0.02, -0.11, 0]} scale={[0.012, 0.22, 0.012]} castShadow />
        <mesh geometry={geo.sphere(10)} material={mats.handleWood} position={[-0.02, -0.23, 0.006]} scale={[0.034, 0.048, 0.016]} />
        <mesh geometry={geo.cylinder(6)} material={mats.iron} position={[0.024, -0.1, 0.006]} scale={[0.01, 0.2, 0.01]} castShadow />
        <mesh geometry={geo.sphere(10)} material={mats.iron} position={[0.024, -0.21, 0.018]} scale={[0.042, 0.032, 0.028]} />
      </group>

      {/* Hook 3: Heavy cast-iron pan */}
      <group position={[0, -0.05, 0.054]}>
        <mesh geometry={geo.box()} material={mats.iron} position={[0, -0.11, 0]} scale={[0.022, 0.22, 0.012]} castShadow />
        <mesh geometry={geo.cylinder(18)} material={mats.iron} position={[0, -0.3, 0.008]} rotation={[Math.PI / 2, 0, 0]} scale={[0.28, 0.044, 0.28]} castShadow />
        <mesh geometry={geo.cylinder(12)} material={mats.brass} position={[0, -0.185, 0.014]} rotation={[Math.PI / 2, 0, 0]} scale={[0.028, 0.01, 0.028]} />
      </group>

      {/* Hook 4: Small copper saucepan */}
      <group position={[0.2, -0.05, 0.052]}>
        <mesh geometry={geo.box()} material={mats.brass} position={[0, -0.095, 0]} scale={[0.015, 0.19, 0.01]} castShadow />
        <mesh geometry={geo.cylinder(16)} material={mats.copper} position={[0, -0.24, 0.012]} rotation={[Math.PI / 2, 0, 0]} scale={[0.19, 0.045, 0.19]} castShadow />
      </group>

      {/* Hook 5: Folded red-and-cream linen kitchen towel */}
      <group position={[0.4, -0.035, 0.052]}>
        <mesh geometry={geo.softBox(0.18)} material={mats.towelCream} position={[0, -0.13, 0]} scale={[0.115, 0.26, 0.026]} castShadow />
        <mesh geometry={geo.box()} material={mats.towelRed} position={[0, -0.22, 0.014]} scale={[0.112, 0.032, 0.006]} />
        <mesh geometry={geo.box()} material={mats.towelRed} position={[0, -0.17, 0.014]} scale={[0.112, 0.016, 0.006]} />
      </group>
    </group>
  )
}

/** Rustic timber wall shelf with either hanging ceramic mugs or kitchen spice jars. */
function WallSpiceShelf({ position, mugs = false }: { position: Vec3; mugs?: boolean }) {
  const mats = useMemo(
    () => ({
      wood: storybook({ color: '#6b4227', roughness: 0.85, rim: 0.14 }),
      brass: storybook({ color: '#caa04e', roughness: 0.34, metalness: 0.52, rim: 0.25 }),
      copper: storybook({ color: '#c46c3e', roughness: 0.36, metalness: 0.56, rim: 0.26 }),
      cream: storybook({ color: '#e9dec8', roughness: 0.62, rim: 0.16 }),
      clay: storybook({ color: '#a84738', roughness: 0.65, rim: 0.16 }),
      sage: storybook({ color: '#526e62', roughness: 0.65, rim: 0.16 }),
      gold: storybook({ color: '#d7a144', roughness: 0.55, rim: 0.18 }),
    }),
    [],
  )

  return (
    <group position={position}>
      {/* Shelf ledge & end brackets */}
      <mesh geometry={geo.box()} material={mats.wood} position={[0, 0, 0.072]} scale={[0.56, 0.032, 0.15]} castShadow receiveShadow />
      {[-0.22, 0.22].map((bx) => (
        <mesh key={bx} geometry={geo.box()} material={mats.wood} position={[bx, -0.055, 0.048]} scale={[0.026, 0.09, 0.1]} castShadow />
      ))}
      {mugs ? (
        <>
          {/* Brass peg hooks & 3 ceramic cocoa mugs */}
          {[-0.14, 0, 0.14].map((mx, i) => {
            const cupMat = i === 0 ? mats.clay : i === 1 ? mats.cream : mats.sage
            return (
              <group key={mx} position={[mx, -0.055, 0.088]}>
                <mesh geometry={geo.cylinder(6)} material={mats.brass} position={[0, 0.035, 0]} scale={[0.01, 0.035, 0.01]} />
                <mesh geometry={geo.cylinder(12)} material={cupMat} position={[0, -0.032, 0]} scale={[0.066, 0.072, 0.066]} castShadow />
              </group>
            )
          })}
          {/* Copper tea canister & honey pot on top */}
          <mesh geometry={geo.cylinder(12)} material={mats.copper} position={[-0.11, 0.072, 0.076]} scale={[0.088, 0.115, 0.088]} castShadow />
          <mesh geometry={geo.cylinder(10)} material={mats.gold} position={[0.09, 0.058, 0.078]} scale={[0.068, 0.085, 0.068]} castShadow />
        </>
      ) : (
        <>
          {/* Spice jars & brass oil cruet */}
          {[
            { x: -0.19, h: 0.09, r: 0.054, m: mats.clay },
            { x: -0.08, h: 0.105, r: 0.058, m: mats.sage },
            { x: 0.04, h: 0.082, r: 0.052, m: mats.cream },
            { x: 0.15, h: 0.128, r: 0.06, m: mats.copper },
          ].map((jar, i) => (
            <group key={i} position={[jar.x, 0.016 + jar.h / 2, 0.074]}>
              <mesh geometry={geo.cylinder(10)} material={jar.m} scale={[jar.r, jar.h, jar.r]} castShadow />
              <mesh geometry={geo.cylinder(10)} material={mats.brass} position={[0, jar.h / 2 + 0.008, 0]} scale={[jar.r * 0.78, 0.016, jar.r * 0.78]} />
            </group>
          ))}
        </>
      )}
    </group>
  )
}

/** Layered winter evergreen wreath with crimson berries, brass bell, and bow. */
function WallWreath({ position }: { position: Vec3 }) {
  const mats = useMemo(
    () => ({
      pineDark: storybook({ color: '#1f442b', roughness: 0.92, rim: 0.14 }),
      pineLight: storybook({ color: '#2d5c3b', roughness: 0.9, rim: 0.14 }),
      berry: storybook({ color: '#b42b29', roughness: 0.35, rim: 0.25 }),
      ribbon: storybook({ color: '#9c2825', roughness: 0.75, rim: 0.18 }),
      bell: storybook({ color: '#d7a846', roughness: 0.3, metalness: 0.55, rim: 0.3 }),
    }),
    [],
  )

  return (
    <group position={position}>
      {Array.from({ length: 14 }, (_, i) => {
        const a = (i / 14) * Math.PI * 2
        const r = 0.205
        return (
          <mesh
            key={i}
            geometry={geo.sphere(10)}
            material={i % 2 === 0 ? mats.pineDark : mats.pineLight}
            position={[Math.cos(a) * r, Math.sin(a) * r, (i % 2) * 0.014]}
            rotation={[0, 0, a + 0.35]}
            scale={[0.105, 0.068, 0.056]}
            castShadow
          />
        )
      })}
      {[0.45, 1.35, 2.1, 3.05, 3.85, 5.15].map((a, i) => (
        <mesh
          key={i}
          geometry={geo.sphere(8)}
          material={mats.berry}
          position={[Math.cos(a) * 0.21, Math.sin(a) * 0.21, 0.042]}
          scale={0.022}
        />
      ))}
      {/* Brass bell inside top arch */}
      <mesh geometry={geo.cone(12)} material={mats.bell} position={[0, 0.11, 0.028]} scale={[0.048, 0.062, 0.048]} castShadow />
      {/* Crimson bow & tails at the bottom */}
      <mesh geometry={geo.sphere(8)} material={mats.ribbon} position={[-0.046, -0.205, 0.042]} rotation={[0, 0, 0.45]} scale={[0.052, 0.028, 0.022]} />
      <mesh geometry={geo.sphere(8)} material={mats.ribbon} position={[0.046, -0.205, 0.042]} rotation={[0, 0, -0.45]} scale={[0.052, 0.028, 0.022]} />
      <mesh geometry={geo.box()} material={mats.ribbon} position={[-0.024, -0.285, 0.036]} rotation={[0, 0, -0.18]} scale={[0.03, 0.14, 0.012]} castShadow />
      <mesh geometry={geo.box()} material={mats.ribbon} position={[0.024, -0.285, 0.036]} rotation={[0, 0, 0.18]} scale={[0.03, 0.14, 0.012]} castShadow />
    </group>
  )
}

/** Vintage oak wall clock with canvas dial and gently swinging brass pendulum. */
function VintageWallClock({ position }: { position: Vec3 }) {
  const pendulumRef = useRef<THREE.Group>(null)
  const faceTex = useMemo(() => makeClockFaceTexture(), [])
  const faceMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        map: faceTex ?? undefined,
        roughness: 0.7,
      }),
    [faceTex],
  )
  const woodMat = useMemo(() => storybook({ color: '#4d2f1b', roughness: 0.82, rim: 0.14 }), [])
  const brassMat = useMemo(() => storybook({ color: '#caa04e', roughness: 0.3, metalness: 0.58, rim: 0.3 }), [])
  const recessMat = useMemo(() => storybook({ color: '#21150f', roughness: 0.92, rim: 0.05 }), [])

  useLayoutEffect(
    () => () => {
      faceTex?.dispose()
      faceMat.dispose()
    },
    [faceTex, faceMat],
  )

  useFrame(({ clock }) => {
    if (pendulumRef.current) {
      pendulumRef.current.rotation.z = 0.08 * Math.sin(clock.elapsedTime * 2.15)
    }
  })

  return (
    <group position={position}>
      {/* Round bezel & lower pendulum case */}
      <mesh geometry={geo.cylinder(22)} material={woodMat} position={[0, 0.12, 0.016]} rotation={[Math.PI / 2, 0, 0]} scale={[0.38, 0.044, 0.38]} castShadow />
      <mesh geometry={geo.cylinder(20)} material={brassMat} position={[0, 0.12, 0.028]} rotation={[Math.PI / 2, 0, 0]} scale={[0.32, 0.024, 0.32]} />
      <mesh geometry={geo.plane()} material={faceMat} position={[0, 0.12, 0.042]} scale={[0.295, 0.295, 1]} />
      {/* Pendulum box */}
      <mesh geometry={geo.box()} material={woodMat} position={[0, -0.15, 0.014]} scale={[0.21, 0.28, 0.042]} castShadow />
      <mesh geometry={geo.box()} material={recessMat} position={[0, -0.15, 0.028]} scale={[0.14, 0.22, 0.018]} />
      <group ref={pendulumRef} position={[0, -0.04, 0.04]}>
        <mesh geometry={geo.cylinder(6)} material={brassMat} position={[0, -0.095, 0]} scale={[0.008, 0.17, 0.008]} />
        <mesh geometry={geo.cylinder(14)} material={brassMat} position={[0, -0.185, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[0.068, 0.014, 0.068]} />
      </group>
    </group>
  )
}

/** Crossed vintage ash-wood snowshoes hanging on cedar pegs. */
function CrossedSnowshoes({ position }: { position: Vec3 }) {
  const mats = useMemo(
    () => ({
      ash: storybook({ color: '#9e6e3f', roughness: 0.84, rim: 0.15 }),
      leather: storybook({ color: '#4a291a', roughness: 0.88, rim: 0.12 }),
      rawhide: storybook({ color: '#cfb58c', roughness: 0.92, rim: 0.1 }),
      peg: storybook({ color: '#5c3821', roughness: 0.86, rim: 0.12 }),
    }),
    [],
  )

  return (
    <group position={position}>
      <mesh geometry={geo.cylinder(8)} material={mats.peg} position={[0, 0.16, 0.02]} rotation={[Math.PI / 2, 0, 0]} scale={[0.028, 0.07, 0.028]} castShadow />
      {[-0.36, 0.36].map((tilt, idx) => (
        <group key={idx} position={[0, 0, 0.024 + idx * 0.024]} rotation={[0, 0, tilt]}>
          {/* Outer steam-bent hoop & tail */}
          <mesh geometry={geo.torus(18)} material={mats.ash} position={[0, 0.07, 0]} scale={[0.155, 0.27, 0.032]} castShadow />
          <mesh geometry={geo.box()} material={mats.ash} position={[0, -0.25, 0]} scale={[0.028, 0.18, 0.016]} castShadow />
          {/* Crossbars & leather toe harness */}
          <mesh geometry={geo.box()} material={mats.ash} position={[0, 0.16, 0]} scale={[0.19, 0.02, 0.016]} />
          <mesh geometry={geo.box()} material={mats.ash} position={[0, -0.09, 0]} scale={[0.15, 0.02, 0.016]} />
          <mesh geometry={geo.box()} material={mats.leather} position={[0, 0.07, 0.012]} scale={[0.11, 0.055, 0.016]} />
          {/* Rawhide webbing */}
          {[-0.06, 0, 0.06].map((wx) => (
            <mesh key={wx} geometry={geo.box()} material={mats.rawhide} position={[wx, 0.04, -0.002]} scale={[0.008, 0.38, 0.006]} />
          ))}
        </group>
      ))}
    </group>
  )
}

/** Woven Nordic wall tapestry hanging from a turned cedar dowel with fringe tassels. */
function WallTapestry({ position }: { position: Vec3 }) {
  const tapTex = useMemo(() => makeTapestryTexture(), [])
  const tapMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        map: tapTex ?? undefined,
        roughness: 0.96,
      }),
    [tapTex],
  )
  const dowelMat = useMemo(() => storybook({ color: '#5c3821', roughness: 0.82, rim: 0.14 }), [])
  const brassMat = useMemo(() => storybook({ color: '#caa04e', roughness: 0.32, metalness: 0.55, rim: 0.25 }), [])
  const fringeMat = useMemo(() => storybook({ color: '#dfd0b4', roughness: 0.98, rim: 0.1 }), [])

  useLayoutEffect(
    () => () => {
      tapTex?.dispose()
      tapMat.dispose()
    },
    [tapTex, tapMat],
  )

  return (
    <group position={position}>
      {/* Turned cedar dowel & brass finials */}
      <mesh geometry={geo.cylinder(10)} material={dowelMat} position={[0, 0.35, 0.022]} rotation={[0, 0, Math.PI / 2]} scale={[0.02, 0.62, 0.02]} castShadow />
      {[-0.315, 0.315].map((fx) => (
        <mesh key={fx} geometry={geo.sphere(8)} material={brassMat} position={[fx, 0.35, 0.022]} scale={0.022} />
      ))}
      {/* Woven hanging panel */}
      <mesh geometry={geo.box()} material={tapMat} position={[0, 0.02, 0.016]} scale={[0.52, 0.65, 0.012]} castShadow receiveShadow />
      {/* Cream fringe tassels along bottom edge */}
      {Array.from({ length: 9 }, (_, i) => (
        <mesh
          key={i}
          geometry={geo.box()}
          material={fringeMat}
          position={[-0.22 + i * 0.055, -0.34, 0.016]}
          scale={[0.014, 0.075, 0.01]}
        />
      ))}
    </group>
  )
}

/** South-wall interior decor (culls only if the camera exits outside the south wall plane). */
function SouthWallDecor() {
  const camera = useThree((s) => s.camera)
  const groupRef = useRef<THREE.Group>(null)

  useFrame(() => {
    if (groupRef.current) {
      groupRef.current.visible = camera.position.z < ROOM.z - 0.08
    }
  })

  return (
    <group ref={groupRef} position={[0, 0, ROOM.z]} rotation={[0, Math.PI, 0]}>
      <WallWreath position={[-0.36, 1.82, 0.13]} />
      <FramedPainting position={[1.15, 1.72, 0.12]} size={[0.54, 0.44]} kind="cabin" />
      <FramedPainting position={[1.88, 1.72, 0.12]} size={[0.44, 0.54]} kind="botanical" />
      <WallTapestry position={[3.12, 1.72, 0.12]} />
    </group>
  )
}

// ── the storm, through glass ──────────────────────────────────────────────
const STORM_VERTEX = `varying vec2 at; void main(){ at=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`
const STORM_FRAGMENT = `
  varying vec2 at;
  uniform float time,gust,aspect,glass,tall;
  float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
  float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y); }
  float fir(vec2 p,float x,float w,float h,float sway){
    p.x-=x+sway*p.y*p.y; float y=p.y/h; if(y>1.||y<-1.) return 0.;
    float tier=fract(y*6.); return smoothstep(.02,0.,abs(p.x)-w*(1.-y)*(.5+.5*(1.-tier)));
  }
  void main(){
    vec2 p=vec2(at.x*aspect,at.y);
    vec3 c=mix(vec3(.052,.085,.16),vec3(.012,.02,.05),at.y);
    float sway=.02*sin(time*1.7)+.05*gust*sin(time*3.1);
    if(glass>.5){
    float far=max(fir(p,.2,.2,.74,sway),max(fir(p,.75,.24,.9,sway*.8),fir(p,1.3,.2,.68,sway*1.2)));
    c=mix(c,vec3(.016,.026,.05),far*.85);
    float near=max(fir(p,-.02,.3,1.15,sway*1.3),fir(p,aspect+.02,.34,1.25,sway));
    c=mix(c,vec3(.006,.01,.022),near);
    }
    p*=tall;
    float sheet=noise(p*vec2(2.2,4.)+vec2(time*(1.4+1.8*gust),time*.5));
    c+=vec3(.16,.2,.27)*sheet*sheet*(.18+.75*gust);
    for(int i=0;i<4;i++){
      float k=float(i), s=8.+k*5.;
      float slant=.35+.2*gust;
      vec2 q=vec2(p.x+p.y*slant,p.y)*s;
      q.x+=time*s*(.55+.2*k)*(.7+.35*sin(time*.4)); q.y+=time*s*(.22+.04*k);
      q.x*=.42;
      vec2 cell=floor(q), f=fract(q)-.5;
      float r=hash(cell+k*17.);
      f-=vec2(hash(cell+3.)-.5,hash(cell+9.)-.5)*.6;
      float flake=smoothstep(.11+.05*r,.0,length(f*vec2(.62,1.)))*step(.4,r);
      c+=vec3(.62,.74,.95)*flake*(.46-.08*k)*(.5+.6*gust);
    }
    vec2 pane=abs(fract(at*vec2(3.,2.))-.5)*2.;
    float edge=pow(max(pane.x,pane.y),3.)*.5+pane.x*pane.y*.75;
    float frost=smoothstep(.5,1.1,edge+.3*noise(at*vec2(44.,30.)))*glass;
    c=mix(c,vec3(.3,.39,.55),frost*.75);
    gl_FragColor=vec4(c,1.);
  }`

/** The blizzard. `glass` adds frost; without it, it is the open doorway. */
function Storm({ size, glass = 1 }: { size: [number, number]; glass?: number }) {
  const material = useMemo(
    () => new THREE.ShaderMaterial({
      vertexShader: STORM_VERTEX, fragmentShader: STORM_FRAGMENT, toneMapped: false,
      uniforms: { time: { value: 0 }, gust: { value: 0 }, aspect: { value: size[0] / size[1] }, glass: { value: glass }, tall: { value: size[1] } },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [size[0], size[1], glass],
  )
  useFrame(({ clock }) => {
    material.uniforms.time.value = clock.elapsedTime
    material.uniforms.gust.value = gusts(clock.elapsedTime)
  })
  return <mesh geometry={geo.plane()} material={material} scale={[size[0], size[1], 1]} />
}

// ── the fire ──────────────────────────────────────────────────────────────
const FLAME = `
  varying vec2 at;
  uniform float time,seed;
  float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
  float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y); }
  void main(){
    vec2 p=vec2((at.x-.5)*2.,at.y);
    float n=noise(vec2(p.x*2.6+seed,p.y*2.8-time*2.6))*.65+noise(vec2(p.x*6.+seed,p.y*6.-time*4.4))*.35;
    p.x+=(n-.5)*.75*p.y;
    float tongues=.62+.38*noise(vec2(p.x*3.+seed*2.,time*1.5));
    float body=1.-smoothstep(.0,1.,length(vec2(p.x*(1.05+.7*p.y),max(0.,p.y-.1)/tongues*1.08)));
    body=smoothstep(.02,.62,body*(.55+.95*n));
    vec3 c=mix(vec3(1.1,.16,.02),vec3(1.5,.62,.12),smoothstep(.15,.6,body));
    c=mix(c,vec3(1.7,1.25,.6),smoothstep(.62,1.,body));
    gl_FragColor=vec4(c*body,body);
  }`

function Fire() {
  const flames = useMemo(
    () => [0, 1, 2].map((i) => new THREE.ShaderMaterial({
      vertexShader: STORM_VERTEX, fragmentShader: FLAME, transparent: true, depthWrite: false, toneMapped: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: { time: { value: 0 }, seed: { value: i * 5.3 } },
    })),
    [],
  )
  const main = useRef<THREE.PointLight>(null)
  const low = useRef<THREE.PointLight>(null)
  useFrame(({ clock }) => {
    const t = clock.elapsedTime
    flames.forEach((f) => { f.uniforms.time.value = t })
    const flicker = 1 + 0.14 * Math.sin(t * 8.7) + 0.09 * Math.sin(t * 16.3 + 1.2) + 0.06 * Math.sin(t * 27.1)
    main.current!.intensity = 5.2 * flicker
    main.current!.position.y = 0.72 + 0.03 * Math.sin(t * 11.3)
    main.current!.position.z = 0.65 + 0.02 * Math.cos(t * 13.7)
    low.current!.intensity = 1.85 * (1.9 - flicker)
  })
  return (
    <group>
      {flames.map((m, i) => (
        <mesh
          key={i}
          geometry={geo.plane()}
          material={m}
          position={[(i - 1) * 0.14, 0.48 + (i === 1 ? 0.06 : 0), 0.14 + i * 0.035]}
          rotation={[0, (i - 1) * 0.25, 0]}
          scale={[0.66, i === 1 ? 0.76 : 0.6, 1]}
        />
      ))}
      <pointLight ref={main} color="#ff9644" position={[0, 0.72, 0.65]} distance={8.5} decay={1.75} />
      <pointLight ref={low} color="#ff6022" position={[0, 0.3, 0.36]} distance={3.2} decay={2} />
    </group>
  )
}

// ── snow that comes in with her ───────────────────────────────────────────
function DoorSnow({ open }: { open: React.MutableRefObject<number> }) {
  const COUNT = 260
  const { points, at, v } = useMemo(() => {
    const at = new Float32Array(COUNT * 3).fill(-9)
    const v = new Float32Array(COUNT * 4)
    const points = new THREE.Points(
      new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(at, 3)),
      new THREE.PointsMaterial({ color: '#dfe9f7', size: 0.026, map: puffTexture(), transparent: true, opacity: 0.9, depthWrite: false }),
    )
    points.frustumCulled = false
    return { points, at, v }
  }, [])
  const next = useRef(0)
  useFrame(({ clock }, raw) => {
    const dt = Math.min(raw, 0.05)
    const t = clock.elapsedTime
    for (let n = 0; n < 5 * open.current; n++) {
      const i = next.current++ % COUNT
      at.set([DOOR.x + (Math.random() - 0.5) * 0.8, 0.2 + Math.random() * 1.7, ROOM.z - 0.05], i * 3)
      v.set([-0.5 - Math.random() * 0.9, -0.1 - 0.3 * Math.random(), -1.2 - 1.9 * Math.random(), 2.4], i * 4)
    }
    for (let i = 0; i < COUNT; i++) {
      if ((v[i * 4 + 3] -= dt) <= 0) {
        at[i * 3 + 1] = -9
        continue
      }
      const drag = Math.exp(-1.5 * dt)
      v[i * 4] = v[i * 4] * drag + Math.sin(t * 3 + i) * 0.5 * dt
      v[i * 4 + 1] = v[i * 4 + 1] * drag - 0.5 * dt
      v[i * 4 + 2] *= drag
      at[i * 3] += v[i * 4] * dt
      at[i * 3 + 1] = Math.max(0.065, at[i * 3 + 1] + v[i * 4 + 1] * dt)
      at[i * 3 + 2] += v[i * 4 + 2] * dt
    }
    points.geometry.attributes.position.needsUpdate = true
  })
  return <primitive object={points} />
}

/** Solid, opaque, paneled timber door + frame + iron hinges + brass latch. Never culled or see-through. */
function Door({ open }: { open: React.MutableRefObject<number> }) {
  const leaf = useRef<THREE.Group>(null)
  const stormGroup = useRef<THREE.Group>(null)
  const camera = useThree((s) => s.camera)

  useFrame(() => {
    const o = open.current
    // Swings inward into the cabin (+Z in south wall space = -Z in world space).
    if (leaf.current) leaf.current.rotation.y = -1.56 * o
    if (stormGroup.current) {
      stormGroup.current.visible = o > 0.004 && camera.position.z < ROOM.z - 0.04
    }
  })

  // In the south wall's own space, where +X is the room's west and +Z points inside.
  const x = -DOOR.x
  const w = DOOR.width
  const h = DOOR.height
  const thick = 0.068

  const leafParts = useMemo<Piece[]>(
    () => [
      // Solid opaque interior core slab (never any gaps between planks or panels!)
      [[w / 2, h / 2, 0], [w - 0.012, h - 0.015, 0.042], '#663c24'],
      // Left & right vertical stiles
      [[0.068, h / 2, 0], [0.136, h - 0.012, thick], '#74452a'],
      [[w - 0.068, h / 2, 0], [0.136, h - 0.012, thick], '#74452a'],
      // Bottom, middle lock, and top rails
      [[w / 2, 0.1, 0], [w - 0.012, 0.19, thick], '#74452a'],
      [[w / 2, 0.98, 0], [w - 0.012, 0.16, thick], '#74452a'],
      [[w / 2, h - 0.1, 0], [w - 0.012, 0.19, thick], '#74452a'],
      // 4 raised & recessed timber panels (interior + exterior faces)
      ...[0.28, w - 0.28].flatMap((px): Piece[] => [
        [[px, 0.54, 0], [w * 0.34, 0.62, 0.052], '#5a341f'],
        [[px, 1.54, 0], [w * 0.34, 0.84, 0.052], '#5a341f'],
      ]),
      // Vertical decorative plank tongue grooves inside panels
      ...[0.28, w - 0.28].flatMap((px): Piece[] => [
        [[px, 0.54, 0.028], [0.008, 0.58, 0.008], '#462615'],
        [[px, 1.54, 0.028], [0.008, 0.8, 0.008], '#462615'],
      ]),
      // Wrought-iron strap hinges (both interior & exterior faces)
      ...[0.42, 1.72].flatMap((hy): Piece[] => [
        [[0.26, hy, 0.038], [0.48, 0.055, 0.014], '#242123'],
        [[0.26, hy, -0.038], [0.48, 0.055, 0.014], '#242123'],
      ]),
      // Brass escutcheon backplate, handle lever, and deadbolt latch (interior & exterior)
      [[w - 0.085, 0.99, 0.04], [0.055, 0.19, 0.014], '#c99b49'],
      [[w - 0.085, 0.99, -0.04], [0.055, 0.19, 0.014], '#c99b49'],
      [[w - 0.12, 0.98, 0.06], [0.11, 0.026, 0.032], '#ddb25e'],
      [[w - 0.12, 0.98, -0.06], [0.11, 0.026, 0.032], '#ddb25e'],
      [[w - 0.085, 1.05, 0.05], [0.028, 0.028, 0.022], '#ddb25e'],
    ],
    [w, h, thick],
  )

  const frame = useMemo<Piece[]>(
    () => [
      // Heavy timber door jambs & lintel
      [[x - w / 2 - 0.085, h / 2, 0.05], [0.19, h + 0.02, 0.25], '#6b4228'],
      [[x + w / 2 + 0.085, h / 2, 0.05], [0.19, h + 0.02, 0.25], '#6b4228'],
      [[x, h + 0.085, 0.05], [w + 0.44, 0.18, 0.27], '#6b4228'],
      // Oak threshold sill
      [[x, 0.032, 0.04], [w + 0.2, 0.045, 0.28], '#4e311e'],
      // Cozy doormat inside the threshold
      [[x, 0.05, 0.48], [0.95, 0.026, 0.56], '#7a3f33'],
    ],
    [x, w, h],
  )

  return (
    <group position={[0, 0, ROOM.z]} rotation={[0, Math.PI, 0]}>
      <group ref={stormGroup} position={[x, h / 2, -0.1]}>
        <Storm size={[w + 0.2, h]} glass={0} />
      </group>
      {/* Hung on the east jamb; swings cleanly inward into the room (+Z in south-wall space). */}
      <group ref={leaf} position={[x - w / 2, 0.025, 0.04]}>
        <Pieces of={leafParts} />
      </group>
      <Pieces of={frame} />
    </group>
  )
}

// ── candles & cozy lighting ────────────────────────────────────────────────
interface CandleSpec {
  pos: Vec3
  height?: number
  radius?: number
  light?: boolean
  intensity?: number
  distance?: number
}

function CandleCluster({
  candles,
  seed = 1,
}: {
  candles: CandleSpec[]
  seed?: number
}) {
  const flames = useRef<THREE.Mesh[]>([])
  const halos = useRef<THREE.Mesh[]>([])
  const lights = useRef<(THREE.PointLight | null)[]>([])

  const waxMat = useMemo(
    () => storybook({ color: '#f3e5cb', emissive: '#ff9538', emissiveIntensity: 0.22, roughness: 0.52, rim: 0.14 }),
    [],
  )
  const holderMat = useMemo(
    () => storybook({ color: '#b88c48', roughness: 0.36, metalness: 0.52, rim: 0.28 }),
    [],
  )
  const wickMat = useMemo(() => storybook({ color: '#1b1614', roughness: 1, rim: 0 }), [])
  const flameOuter = useMemo(() => glow('#ffaa48', 0.88), [])
  const flameCore = useMemo(() => glow('#fff3c4', 1), [])
  const haloMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: new THREE.Color('#ff9d42'),
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    [],
  )
  useLayoutEffect(() => () => haloMat.dispose(), [haloMat])

  useFrame(({ clock }) => {
    const t = clock.elapsedTime
    candles.forEach((c, i) => {
      const ph = seed * 3.1 + i * 2.17
      const flick = 0.88 + 0.13 * Math.sin(t * 7.8 + ph) + 0.07 * Math.sin(t * 15.6 + ph * 1.3)
      const sway = 0.004 * Math.sin(t * 5.2 + ph)
      const fl = flames.current[i]
      if (fl) {
        const r = (c.radius ?? 0.028) * 0.42
        fl.scale.set(r * (0.94 + 0.08 * flick), r * 2.55 * flick, r)
        fl.position.x = sway
      }
      const hl = halos.current[i]
      if (hl) hl.scale.setScalar((c.radius ?? 0.028) * 4.4 * flick)
      const lt = lights.current[i]
      if (lt && c.light) {
        lt.intensity = (c.intensity ?? 1.8) * flick
      }
    })
  })

  return (
    <group>
      {candles.map((c, i) => {
        const h = c.height ?? 0.14
        const r = c.radius ?? 0.028
        return (
          <group key={i} position={c.pos}>
            {/* Brass saucer base */}
            <mesh geometry={geo.cylinder(14)} material={holderMat} position={[0, 0.008, 0]} scale={[r * 2.9, 0.014, r * 2.9]} castShadow />
            {/* Wax pillar */}
            <mesh geometry={geo.cylinder(16)} material={waxMat} position={[0, h / 2 + 0.012, 0]} scale={[r * 2, h, r * 2]} castShadow />
            {/* Subtle melted collar */}
            <mesh geometry={geo.torus(14)} material={waxMat} position={[0, h + 0.008, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[r * 1.8, r * 1.8, r * 0.9]} />
            {/* Wick */}
            <mesh geometry={geo.cylinder(6)} material={wickMat} position={[0, h + 0.018, 0]} scale={[0.003, 0.016, 0.003]} />
            {/* Teardrop outer flame & bright inner core */}
            <mesh
              ref={(el) => { if (el) flames.current[i] = el }}
              geometry={geo.sphere(10)}
              material={flameOuter}
              position={[0, h + 0.042, 0]}
              scale={[r * 0.42, r * 1.08, r * 0.42]}
            />
            <mesh
              geometry={geo.sphere(8)}
              material={flameCore}
              position={[0, h + 0.036, 0]}
              scale={[r * 0.22, r * 0.56, r * 0.22]}
            />
            <mesh
              ref={(el) => { if (el) halos.current[i] = el }}
              geometry={geo.sphere(8)}
              material={haloMat}
              position={[0, h + 0.044, 0]}
              scale={r * 4.4}
              renderOrder={5}
            />
            {c.light ? (
              <pointLight
                ref={(el) => { lights.current[i] = el }}
                color="#ffa24c"
                intensity={c.intensity ?? 1.8}
                distance={c.distance ?? 5.2}
                decay={1.85}
                position={[0, h + 0.09, 0]}
              />
            ) : null}
          </group>
        )
      })}
    </group>
  )
}

// ── sculpted reindeer & moose decor ───────────────────────────────────────
function ReindeerFigurine({ position, rotation = 0, scale = 1, color = '#7b4f2c' }: { position: Vec3; rotation?: number; scale?: number; color?: string }) {
  const mat = useMemo(() => storybook({ color, roughness: 0.55, metalness: 0.18, rim: 0.22 }), [color])
  const antlerMat = useMemo(() => storybook({ color: '#c89b52', roughness: 0.4, metalness: 0.45, rim: 0.25 }), [])
  return (
    <group position={position} rotation={[0, rotation, 0]} scale={scale}>
      {/* Body & neck */}
      <mesh geometry={geo.softBox(0.28)} material={mat} position={[0, 0.1, 0]} scale={[0.045, 0.048, 0.12]} />
      <mesh geometry={geo.cylinder(8)} material={mat} position={[0, 0.145, 0.045]} rotation={[0.45, 0, 0]} scale={[0.025, 0.075, 0.028]} />
      {/* Head & snout */}
      <mesh geometry={geo.softBox(0.25)} material={mat} position={[0, 0.185, 0.074]} rotation={[0.25, 0, 0]} scale={[0.028, 0.028, 0.052]} />
      {/* 4 slender legs */}
      {[-0.015, 0.015].map((lx) =>
        [-0.04, 0.04].map((lz) => (
          <mesh key={`${lx}-${lz}`} geometry={geo.cylinder(6)} material={mat} position={[lx, 0.044, lz]} scale={[0.009, 0.088, 0.009]} />
        )),
      )}
      {/* Antlers */}
      {[-1, 1].map((s) => (
        <group key={s} position={[s * 0.012, 0.2, 0.06]}>
          <mesh geometry={geo.cylinder(5)} material={antlerMat} position={[s * 0.012, 0.025, -0.005]} rotation={[-0.25, 0, -s * 0.42]} scale={[0.005, 0.058, 0.005]} />
          <mesh geometry={geo.cylinder(5)} material={antlerMat} position={[s * 0.022, 0.042, 0.008]} rotation={[0.3, 0, -s * 0.65]} scale={[0.004, 0.03, 0.004]} />
        </group>
      ))}
    </group>
  )
}

function MoosePlaque({ position }: { position: Vec3 }) {
  const plaqueMat = useMemo(() => storybook({ color: '#3b2416', roughness: 0.72, rim: 0.15 }), [])
  const bronzeMat = useMemo(() => storybook({ color: '#6b4728', roughness: 0.48, metalness: 0.38, rim: 0.22 }), [])
  const antlerMat = useMemo(() => storybook({ color: '#cbb18a', roughness: 0.6, rim: 0.2 }), [])
  return (
    <group position={position}>
      <mesh geometry={geo.softBox(0.12)} material={plaqueMat} scale={[0.42, 0.48, 0.04]} castShadow />
      {/* Moose head & broad nose */}
      <mesh geometry={geo.softBox(0.2)} material={bronzeMat} position={[0, -0.03, 0.065]} scale={[0.11, 0.14, 0.12]} />
      <mesh geometry={geo.softBox(0.26)} material={bronzeMat} position={[0, -0.09, 0.14]} rotation={[0.35, 0, 0]} scale={[0.085, 0.085, 0.14]} />
      {/* Broad palmate moose antlers */}
      {[-1, 1].map((s) => (
        <group key={s} position={[s * 0.06, 0.04, 0.07]}>
          <mesh geometry={geo.softBox(0.22)} material={antlerMat} position={[s * 0.095, 0.045, 0]} rotation={[0.15, s * 0.2, -s * 0.35]} scale={[0.16, 0.095, 0.028]} />
          <mesh geometry={geo.cone(5)} material={antlerMat} position={[s * 0.16, 0.1, 0.01]} rotation={[0, 0, -s * 0.45]} scale={[0.022, 0.06, 0.022]} />
          <mesh geometry={geo.cone(5)} material={antlerMat} position={[s * 0.1, 0.11, 0.01]} rotation={[0, 0, -s * 0.2]} scale={[0.022, 0.06, 0.022]} />
        </group>
      ))}
    </group>
  )
}

// ── Christmas tree in the corner ──────────────────────────────────────────
function ChristmasTree() {
  const bulbMat = useMemo(() => new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.8, 1.0), toneMapped: false }), [])
  const treeLight = useRef<THREE.PointLight>(null)
  const bulbsRef = useRef<THREE.InstancedMesh>(null)
  const col = useMemo(() => new THREE.Color(), [])

  const { pineMat, trunkMat, skirtMat, goldMat, redMat, starMat, bulbs, ornaments, presents } = useMemo(() => {
    const rand = mulberry32(1225)
    const bPts: { pos: Vec3; tint: [number, number, number]; phase: number }[] = []
    const orns: Piece[] = []
    const tiers = 7
    const palette: [number, number, number][] = [
      [1, 0.8, 0.4],
      [1, 0.88, 0.65],
      [1, 0.36, 0.28],
      [0.98, 0.72, 0.26],
    ]
    for (let k = 0; k < tiers; k++) {
      const y = 0.44 + k * 0.27
      const r = 0.68 * (1 - k / (tiers + 0.5))
      const count = Math.round(10 - k * 0.9)
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2 + k * 0.6
        bPts.push({
          pos: [Math.cos(a) * r * 0.96, y - 0.04, Math.sin(a) * r * 0.96],
          tint: palette[(i + k) % palette.length],
          phase: rand() * Math.PI * 2,
        })
        if ((i + k) % 2 === 0 && k < 6) {
          orns.push([
            [Math.cos(a + 0.2) * r * 0.88, y - 0.06, Math.sin(a + 0.2) * r * 0.88],
            [0.056, 0.056, 0.056],
            (i + k) % 4 === 0 ? '#b22c28' : '#dca342',
          ])
        }
      }
    }
    const gifts: Piece[] = [
      [[-0.36, 0.11, 0.32], [0.24, 0.2, 0.22], '#9b2c2a', [0, 0.3, 0]],
      [[-0.36, 0.115, 0.32], [0.25, 0.21, 0.04], '#d9a441', [0, 0.3, 0]],
      [[0.34, 0.095, 0.34], [0.22, 0.17, 0.2], '#2d5c45', [0, -0.4, 0]],
      [[0.34, 0.1, 0.34], [0.04, 0.18, 0.21], '#d9a441', [0, -0.4, 0]],
      [[0.02, 0.085, 0.48], [0.19, 0.15, 0.18], '#c9a97e', [0, 0.12, 0]],
      [[0.02, 0.09, 0.48], [0.2, 0.16, 0.036], '#9b2c2a', [0, 0.12, 0]],
    ]
    return {
      pineMat: storybook({ color: '#1b3f28', roughness: 0.92, rim: 0.12 }),
      trunkMat: storybook({ color: '#4c301e', roughness: 0.9, rim: 0.1 }),
      skirtMat: storybook({ color: '#8a322d', roughness: 1, rim: 0.1 }),
      goldMat: storybook({ color: '#e2ad44', roughness: 0.3, metalness: 0.55, rim: 0.35 }),
      redMat: storybook({ color: '#a82d28', roughness: 0.35, rim: 0.25 }),
      starMat: glow('#ffe38d', 1),
      bulbs: bPts,
      ornaments: orns,
      presents: gifts,
    }
  }, [])

  useLayoutEffect(() => {
    const m = bulbsRef.current
    if (!m) return
    const o = new THREE.Object3D()
    bulbs.forEach((b, i) => {
      o.position.set(...b.pos)
      o.scale.setScalar(0.022)
      o.updateMatrix()
      m.setMatrixAt(i, o.matrix)
      m.setColorAt(i, col.setRGB(...b.tint))
    })
    m.instanceMatrix.needsUpdate = true
    if (m.instanceColor) m.instanceColor.needsUpdate = true
    return () => {
      bulbMat.dispose()
    }
  }, [bulbs, col, bulbMat])

  useFrame(({ clock }) => {
    const t = clock.elapsedTime
    const m = bulbsRef.current
    if (m) {
      for (let i = 0; i < bulbs.length; i++) {
        const tw = 0.65 + 0.35 * Math.sin(t * 2.2 + bulbs[i].phase)
        const [r, g, b] = bulbs[i].tint
        m.setColorAt(i, col.setRGB(r * tw, g * tw, b * tw))
      }
      if (m.instanceColor) m.instanceColor.needsUpdate = true
    }
    if (treeLight.current) {
      treeLight.current.intensity = 1.35 + 0.18 * Math.sin(t * 3.1)
    }
  })

  return (
    <group position={[TREE.x, 0.04, TREE.z]}>
      {/* Tree skirt & trunk */}
      <mesh geometry={geo.cylinder(24)} material={skirtMat} position={[0, 0.012, 0]} scale={[1.38, 0.02, 1.38]} receiveShadow />
      <mesh geometry={geo.cylinder(10)} material={trunkMat} position={[0, 0.22, 0]} scale={[0.14, 0.44, 0.14]} castShadow />
      {/* 7 lush pine tiers */}
      {Array.from({ length: 7 }, (_, k) => {
        const r = 1.42 * (1 - k / 8)
        const h = 0.56 - k * 0.03
        return (
          <mesh
            key={k}
            geometry={geo.cone(12)}
            material={pineMat}
            position={[0, 0.52 + k * 0.27, 0]}
            rotation={[0, k * 0.45, 0]}
            scale={[r, h, r]}
            castShadow
            receiveShadow
          />
        )
      })}
      {/* Star topper */}
      <mesh geometry={geo.sphere(8)} material={starMat} position={[0, 2.38, 0]} scale={[0.09, 0.14, 0.05]} />
      <mesh geometry={geo.sphere(8)} material={goldMat} position={[0, 2.38, 0]} rotation={[0, 0, Math.PI / 4]} scale={[0.09, 0.09, 0.04]} />
      {/* Twinkling fairy bulbs, ornaments, & presents */}
      <instancedMesh ref={bulbsRef} args={[undefined, undefined, bulbs.length]} geometry={geo.sphere(8)} material={bulbMat} />
      <Pieces of={ornaments} shape="ball" cast={false} />
      <Pieces of={presents} />
      <pointLight ref={treeLight} color="#ffbc6c" intensity={1.35} distance={4.8} decay={1.9} position={[0.25, 1.35, 0.25]} />
      {/* Keep redMat referenced cleanly */}
      <mesh geometry={geo.sphere(8)} material={redMat} position={[0, 2.1, 0]} scale={0.03} />
    </group>
  )
}

// ── coffee table with /memories/table-drawing.png ─────────────────────────
function CoffeeTable() {
  const [drawingMap, setDrawingMap] = useState<THREE.Texture | null>(null)

  useEffect(() => {
    if (typeof window === 'undefined') return
    let live = true
    const loader = new THREE.TextureLoader()
    loader.load(
      '/memories/table-drawing.png',
      (tex) => {
        if (!live) {
          tex.dispose()
          return
        }
        tex.colorSpace = THREE.SRGBColorSpace
        tex.anisotropy = 4
        tex.needsUpdate = true
        setDrawingMap(tex)
      },
      undefined,
      () => {},
    )
    return () => {
      live = false
    }
  }, [])

  useEffect(() => () => drawingMap?.dispose(), [drawingMap])

  const woodMat = useMemo(() => storybook({ color: '#6e452a', roughness: 0.84, rim: 0.15 }), [])
  const darkWood = useMemo(() => storybook({ color: '#4d2f1c', roughness: 0.88, rim: 0.12 }), [])
  const mugMat = useMemo(() => storybook({ color: '#e6d8c3', roughness: 0.55, rim: 0.18 }), [])
  const folioMat = useMemo(() => storybook({ color: '#2b2421', roughness: 0.85, rim: 0.1 }), [])
  const printMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        map: drawingMap ?? undefined,
        roughness: 0.72,
      }),
    [drawingMap],
  )
  useLayoutEffect(() => () => printMat.dispose(), [printMat])

  return (
    <group position={[COFFEE_TABLE.x, 0.04, COFFEE_TABLE.z]} rotation={[0, COFFEE_TABLE.rot, 0]}>
      {/* Tabletop, apron & lower shelf */}
      <mesh geometry={geo.softBox(0.06)} material={woodMat} position={[0, 0.42, 0]} scale={[0.92, 0.048, 0.56]} castShadow receiveShadow />
      <mesh geometry={geo.box()} material={darkWood} position={[0, 0.37, 0]} scale={[0.8, 0.06, 0.44]} />
      <mesh geometry={geo.box()} material={darkWood} position={[0, 0.14, 0]} scale={[0.78, 0.025, 0.42]} receiveShadow />
      {/* 4 tapered legs */}
      {[-0.38, 0.38].map((lx) =>
        [-0.21, 0.21].map((lz) => (
          <mesh key={`${lx}-${lz}`} geometry={geo.cylinder(8)} material={darkWood} position={[lx, 0.21, lz]} scale={[0.042, 0.41, 0.042]} castShadow />
        )),
      )}
      {/* Slightly angled drawing card/print resting on a small timber stand/folio */}
      <group position={[0.06, 0.452, 0.03]} rotation={[0, 0.22, 0]}>
        <mesh geometry={geo.box()} material={folioMat} position={[0, 0.015, 0]} rotation={[-0.16, 0, 0]} scale={[0.35, 0.012, 0.28]} castShadow />
        <mesh
          geometry={geo.plane()}
          material={printMat}
          position={[0, 0.023, 0.001]}
          rotation={[-Math.PI / 2 - 0.16, 0, 0]}
          scale={[0.33, 0.26, 1]}
          receiveShadow
        />
      </group>
      {/* Mug & candle cluster */}
      <mesh geometry={geo.cylinder(12)} material={mugMat} position={[-0.28, 0.485, 0.11]} scale={[0.075, 0.088, 0.075]} castShadow />
      <ReindeerFigurine position={[-0.29, 0.444, -0.1]} rotation={0.5} scale={0.72} color="#b48341" />
      <CandleCluster
        seed={17}
        candles={[
          { pos: [0.3, 0.444, -0.12], height: 0.11, radius: 0.028, light: true, intensity: 1.58, distance: 4.5 },
          { pos: [0.36, 0.444, -0.05], height: 0.075, radius: 0.024 },
        ]}
      />
    </group>
  )
}

/** A string of warm bulbs sagging gently between beams. */
function StringLights() {
  const bulb = useMemo(() => new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.45, 0.65), toneMapped: false }), [])
  const { bulbs, cord } = useMemo(() => {
    const pins: Vec3[] = [[-ROOM.x + 0.2, ROOM.height - 0.25, -ROOM.z + 0.25], [-1.3, ROOM.height - 0.23, -ROOM.z + 0.2], [1.6, ROOM.height - 0.23, -ROOM.z + 0.2], [ROOM.x - 0.2, ROOM.height - 0.25, -ROOM.z + 0.3]]
    const points: THREE.Vector3[] = []
    for (let s = 0; s < pins.length - 1; s++) {
      for (let i = 0; i <= 10; i++) {
        const t = i / 10
        points.push(new THREE.Vector3(...pins[s]).lerp(new THREE.Vector3(...pins[s + 1]), t).add(new THREE.Vector3(0, -0.45 * t * (1 - t), 0)))
      }
    }
    return { bulbs: points.filter((_, i) => i % 11 % 2 === 1), cord: new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 120, 0.005, 4) }
  }, [])
  useLayoutEffect(
    () => () => {
      cord.dispose()
      bulb.dispose()
    },
    [cord, bulb],
  )
  const ref = useRef<THREE.InstancedMesh>(null)
  const col = useMemo(() => new THREE.Color(), [])
  useLayoutEffect(() => {
    const o = new THREE.Object3D()
    bulbs.forEach((p, i) => {
      o.position.copy(p).y -= 0.025
      o.scale.setScalar(0.036)
      o.updateMatrix()
      ref.current!.setMatrixAt(i, o.matrix)
      ref.current!.setColorAt(i, col.setRGB(1, 1, 1))
    })
    ref.current!.instanceMatrix.needsUpdate = true
    if (ref.current!.instanceColor) ref.current!.instanceColor.needsUpdate = true
    ref.current!.computeBoundingSphere()
  }, [bulbs, col])
  useFrame(({ clock }) => {
    const m = ref.current
    if (!m) return
    const t = clock.elapsedTime
    for (let i = 0; i < bulbs.length; i++) {
      const tw = 0.78 + 0.22 * Math.sin(t * 2.1 + i * 1.43) * Math.sin(t * 0.9 + i * 2.1)
      m.setColorAt(i, col.setRGB(tw, tw * 0.92, tw * 0.82))
    }
    if (m.instanceColor) m.instanceColor.needsUpdate = true
  })
  return (
    <>
      <mesh geometry={cord} material={storybook({ color: '#2a2420', rim: 0 })} />
      <instancedMesh ref={ref} args={[undefined, undefined, bulbs.length]} geometry={geo.sphere(10)} material={bulb} />
    </>
  )
}

/** Warm golden floating dust motes, hearth sparks, and a cool winter window lightbeam. */
function CabinAtmosphere() {
  const MOTE_COUNT = 64
  const EMBER_COUNT = 22

  const motes = useMemo(() => {
    const rand = mulberry32(319)
    const pos = new Float32Array(MOTE_COUNT * 3)
    const meta = Array.from({ length: MOTE_COUNT }, (_, i) => {
      const x = (rand() - 0.5) * (ROOM.x * 1.8)
      const y = 0.35 + rand() * (ROOM.height - 0.65)
      const z = (rand() - 0.5) * (ROOM.z * 1.8)
      pos.set([x, y, z], i * 3)
      return { x, y, z, phase: rand() * Math.PI * 2, speed: 0.25 + rand() * 0.45 }
    })
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    const m = new THREE.PointsMaterial({
      color: '#ffe5ba',
      size: 0.032,
      map: puffTexture(),
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    const pts = new THREE.Points(g, m)
    pts.frustumCulled = false
    return { pts, pos, meta, g, m }
  }, [])

  const embers = useMemo(() => {
    const rand = mulberry32(419)
    const pos = new Float32Array(EMBER_COUNT * 3)
    const meta = Array.from({ length: EMBER_COUNT }, () => ({
      age: rand(),
      speed: 0.28 + rand() * 0.34,
      phase: rand() * Math.PI * 2,
      offZ: (rand() - 0.5) * 0.55,
    }))
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    const m = new THREE.PointsMaterial({
      color: '#ff9c48',
      size: 0.028,
      map: puffTexture(),
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    const pts = new THREE.Points(g, m)
    pts.frustumCulled = false
    return { pts, pos, meta, g, m }
  }, [])

  const windowBeamMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: { uTime: { value: 0 } },
        vertexShader: `
          varying vec2 vUv;
          varying vec3 vNormalW;
          varying vec3 vViewW;
          void main() {
            vUv = uv;
            vec4 w = modelMatrix * vec4( position, 1.0 );
            vNormalW = normalize( mat3( modelMatrix ) * normal );
            vViewW = normalize( cameraPosition - w.xyz );
            gl_Position = projectionMatrix * viewMatrix * w;
          }
        `,
        fragmentShader: `
          uniform float uTime;
          varying vec2 vUv;
          varying vec3 vNormalW;
          varying vec3 vViewW;
          void main() {
            float softEdge = pow( abs( dot( normalize( vNormalW ), normalize( vViewW ) ) ), 1.4 );
            float along = smoothstep( 0.0, 0.45, vUv.y ) * ( 1.0 - smoothstep( 0.86, 1.0, vUv.y ) );
            float breathe = 0.86 + 0.14 * sin( uTime * 0.55 + vUv.y * 2.5 );
            float a = softEdge * along * breathe * 0.1;
            if ( a <= 0.002 ) discard;
            gl_FragColor = vec4( vec3( 0.62, 0.78, 1.0 ), a );
          }
        `,
      }),
    [],
  )
  const windowBeamGeo = useMemo(() => new THREE.ConeGeometry(1.05, 2.6, 16, 1, true), [])

  useLayoutEffect(
    () => () => {
      motes.g.dispose()
      motes.m.dispose()
      embers.g.dispose()
      embers.m.dispose()
      windowBeamGeo.dispose()
      windowBeamMat.dispose()
    },
    [motes, embers, windowBeamGeo, windowBeamMat],
  )

  useFrame(({ clock }, rawDt) => {
    const t = clock.elapsedTime
    const dt = Math.min(rawDt, 0.05)
    windowBeamMat.uniforms.uTime.value = t

    for (let i = 0; i < MOTE_COUNT; i++) {
      const p = motes.meta[i]
      motes.pos[i * 3] = p.x + Math.sin(t * p.speed + p.phase) * 0.14
      motes.pos[i * 3 + 1] = p.y + Math.sin(t * p.speed * 0.7 + p.phase * 1.4) * 0.09
      motes.pos[i * 3 + 2] = p.z + Math.cos(t * p.speed * 0.85 + p.phase) * 0.14
    }
    motes.g.attributes.position.needsUpdate = true

    for (let i = 0; i < EMBER_COUNT; i++) {
      const e = embers.meta[i]
      e.age = (e.age + dt * e.speed) % 1
      embers.pos[i * 3] = -ROOM.x + 0.35 + Math.sin(t * 2.4 + e.phase) * 0.08 * e.age
      embers.pos[i * 3 + 1] = 0.32 + e.age * 0.72
      embers.pos[i * 3 + 2] = FIRE.z + e.offZ + Math.cos(t * 2.1 + e.phase) * 0.06
    }
    embers.g.attributes.position.needsUpdate = true
  })

  return (
    <group>
      <primitive object={motes.pts} />
      <primitive object={embers.pts} />
      <mesh
        geometry={windowBeamGeo}
        material={windowBeamMat}
        position={[WINDOW.x, (WINDOW.low + WINDOW.high) * 0.5 - 0.18, -ROOM.z + 1.1]}
        rotation={[-1.18, 0, 0]}
        renderOrder={6}
      />
    </group>
  )
}

function Ceiling({ barkMat }: { barkMat: THREE.Material }) {
  const ref = useRef<THREE.Group>(null)
  const camera = useThree((s) => s.camera)
  useFrame(() => { ref.current!.visible = camera.position.y < ROOM.height - 0.05 })
  const ceilingPlanks = useMemo<Piece[]>(() => [[[0, ROOM.height + 0.04, 0], [ROOM.x * 2, 0.06, ROOM.z * 2], '#4b3120']], [])
  const beamGeo = useMemo(() => {
    const parts: THREE.BufferGeometry[] = []
    for (const z of [-2.2, 0, 2.2]) {
      const g = new THREE.CylinderGeometry(0.11, 0.11, ROOM.x * 2, 12, 1, true)
      const uv = g.attributes.uv as THREE.BufferAttribute
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 1.3, uv.getY(i) * (ROOM.x * 1.4))
      g.rotateZ(Math.PI / 2)
      g.translate(0, ROOM.height - 0.09, z)
      parts.push(addVertexColor(g, '#8d5d38'))
    }
    return mergeGeometries(parts)
  }, [])
  useLayoutEffect(() => () => beamGeo.dispose(), [beamGeo])
  return (
    <group ref={ref}>
      <Pieces of={ceilingPlanks} cast={false} />
      <mesh geometry={beamGeo} material={barkMat} />
    </group>
  )
}

// ── static layout data ────────────────────────────────────────────────────
const NORTH_OPEN: Opening[] = [{ from: WINDOW.x - WINDOW.width / 2, to: WINDOW.x + WINDOW.width / 2, low: WINDOW.low, high: WINDOW.high }]
const SOUTH_OPEN: Opening[] = [{ from: -DOOR.x - DOOR.width / 2, to: -DOOR.x + DOOR.width / 2, low: -1, high: DOOR.height }]
const NONE: Opening[] = []

const KITCHEN: Piece[] = (() => {
  const out: Piece[] = []
  const { x, z, w, d, top } = ISLAND
  // The island: cream panels under a thick butcher's block.
  out.push([[x, top - 0.03, z], [w, 0.06, d], '#b07a48'])
  out.push([[x, 0.46, z], [w - 0.16, 0.82, d - 0.14], '#d9cdb8'])
  for (let i = 0; i < 3; i++) out.push([[x + (i - 1) * 0.62, 0.47, z + d / 2 - 0.065], [0.54, 0.66, 0.016], '#e6dcc9'])
  for (let i = 0; i < 3; i++) out.push([[x + (i - 1) * 0.62, 0.72, z + d / 2 - 0.045], [0.1, 0.02, 0.03], '#c79a4b'])
  // North counter beneath the window.
  out.push([[0.45, 0.87, -ROOM.z + 0.34], [4.6, 0.06, 0.66], '#a06c3f'])
  out.push([[0.45, 0.44, -ROOM.z + 0.32], [4.52, 0.82, 0.56], '#5f7a70'])
  for (let i = 0; i < 7; i++) out.push([[-1.42 + i * 0.62, 0.46, -ROOM.z + 0.61], [0.54, 0.68, 0.02], '#6c887d'])
  for (let i = 0; i < 7; i++) out.push([[-1.42 + i * 0.62, 0.72, -ROOM.z + 0.63], [0.09, 0.02, 0.03], '#c79a4b'])
  // Open shelves left of window.
  for (const y of [1.46, 1.92]) out.push([[-1.35, y, -ROOM.z + 0.19], [1.28, 0.04, 0.28], '#7a4e30'])
  // Cast-iron range at east end of north counter.
  out.push([[3.32, 0.46, -ROOM.z + 0.38], [0.92, 0.92, 0.7], '#2b2a2e'], [[3.32, 0.94, -ROOM.z + 0.38], [0.96, 0.04, 0.74], '#3a393e'])
  out.push([[3.32, 0.5, -ROOM.z + 0.74], [0.64, 0.42, 0.03], '#38373c'], [[3.32, 0.74, -ROOM.z + 0.77], [0.56, 0.025, 0.03], '#c79a4b'])
  return out
})()

const JARS: Piece[] = (() => {
  const rand = mulberry32(77)
  const out: Piece[] = []
  const colours = ['#c98b4a', '#a8482f', '#e3d3b0', '#6f8a63', '#d9a441', '#8c5a3a', '#b9c6cc']
  for (const y of [1.48, 1.94]) {
    for (let x = -1.88; x < -0.78; x += 0.14 + rand() * 0.06) {
      const h = 0.1 + rand() * 0.14
      const w = 0.075 + rand() * 0.035
      const c = colours[Math.floor(rand() * colours.length)]
      out.push([[x, y + h / 2, -ROOM.z + 0.2], [w, h, w], c], [[x, y + h + 0.01, -ROOM.z + 0.2], [w * 0.8, 0.02, w * 0.8], '#7a5a3c'])
    }
  }
  out.push([[-1.15, 0.955, -ROOM.z + 0.38], [0.09, 0.11, 0.09], '#b23a34'], [[-0.98, 0.955, -ROOM.z + 0.32], [0.09, 0.11, 0.09], '#f3e8d6'])
  out.push([[2.25, 0.98, -ROOM.z + 0.3], [0.14, 0.17, 0.14], '#e3d3b0'])
  for (let i = 0; i < 4; i++) out.push([[2.22 + i * 0.022, 1.12, -ROOM.z + 0.3 + (i % 2) * 0.03], [0.014, 0.24, 0.014], '#a8713f', [0.1 * (i - 2), 0, 0.12 * (1.5 - i)]])
  out.push([[3.18, 1.04, -ROOM.z + 0.38], [0.24, 0.16, 0.24], '#7f96a6'], [[3.18, 1.13, -ROOM.z + 0.38], [0.14, 0.03, 0.14], '#6d8393'])
  out.push([[3.03, 1.08, -ROOM.z + 0.38], [0.03, 0.14, 0.03], '#7f96a6', [0, 0, 0.7]])
  // Island barstools
  for (const x of [-0.45, 0.65]) {
    out.push([[x, 0.62, -0.02], [0.34, 0.05, 0.34], '#8a5a38'])
    for (let i = 0; i < 4; i++) {
      const a = (i + 0.5) * (Math.PI / 2)
      out.push([[x + Math.cos(a) * 0.13, 0.31, -0.02 + Math.sin(a) * 0.13], [0.03, 0.6, 0.03], '#6d4428', [Math.sin(a) * -0.1, 0, Math.cos(a) * 0.1]])
    }
  }
  return out
})()

const hung = ([at]: Piece) => at[1] > 1.3 && at[2] < -ROOM.z + 0.24
const SHELVES = KITCHEN.filter(hung)
const FITTED = KITCHEN.filter((p) => !hung(p))
const SHELVED = JARS.filter(hung)
const CROCKERY = JARS.filter((p) => !hung(p))

const HEARTH_PLAIN: Piece[] = [
  [[0, 0.56, 0.02], [1.02, 1.12, 0.08], '#171211'],
  [[0, 1.44, 0.34], [2.24, 0.12, 0.54], '#5d3822'],
  [[-0.86, 1.3, 0.38], [0.14, 0.18, 0.34], '#4b2c1a'],
  [[0.86, 1.3, 0.38], [0.14, 0.18, 0.34], '#4b2c1a'],
  [[0, 0.17, 0.24], [0.68, 0.032, 0.3], '#26211f'],
]

const HEARTH_ROUND: Piece[] = [
  [[0, 0.25, 0.17], [0.14, 0.68, 0.14], '#3d2518', [0, 0.2, Math.PI / 2]],
  [[0.02, 0.24, 0.34], [0.13, 0.62, 0.13], '#4a2e1d', [0, -0.15, Math.PI / 2]],
  [[0, 0.36, 0.25], [0.12, 0.54, 0.12], '#332016', [0, 0.5, Math.PI / 2]],
  // Stacked firewood beside hearth
  ...Array.from({ length: 10 }, (_, i): Piece => [[1.42 + (i % 4) * 0.16 + (i > 3 ? 0.07 : 0) + (i > 7 ? 0.09 : 0), 0.12 + (i > 7 ? 0.27 : i > 3 ? 0.135 : 0), 0.26], [0.15, 0.44, 0.15], i % 3 ? '#7a5233' : '#8d613c', [Math.PI / 2, 0, 0]]),
]

const ARMCHAIR: Piece[] = [
  [[0, 0.27, 0.02], [0.78, 0.26, 0.72], '#8d4a3c'],
  [[0, 0.385, 0.04], [0.56, 0.13, 0.62], '#a65a48'],
  [[0, 0.7, -0.35], [0.82, 0.94, 0.2], '#8d4a3c'],
  [[-0.39, 0.48, 0], [0.18, 0.36, 0.74], '#96503f'],
  [[0.39, 0.48, 0], [0.18, 0.36, 0.74], '#96503f'],
  [[0.16, 0.85, -0.35], [0.36, 0.64, 0.25], '#d8c3a0'],
]

const BOOKCASE: Piece[] = (() => {
  const rand = mulberry32(8)
  const out: Piece[] = []
  const at = BOOKSHELF.z
  out.push([[at - 0.74, 1.05, 0.22], [0.06, 2.1, 0.34], '#633c24'], [[at + 0.74, 1.05, 0.22], [0.06, 2.1, 0.34], '#633c24'])
  const colours = ['#8d4a3c', '#3f5d6b', '#c79a4b', '#5f7a70', '#d9cdb8', '#6b3f57', '#49402f']
  for (let y = 0.08; y < 2.12; y += 0.48) {
    out.push([[at, y, 0.22], [1.48, 0.045, 0.34], '#75492c'])
    if (y > 1.95) continue
    for (let x = at - 0.66; x < at + 0.6; ) {
      // Leave a clean gap for the interactive collectible book on the waist-height shelf
      if (Math.abs(y - 1.04) < 0.05 && Math.abs(x - (at + 0.02)) < 0.08) {
        x += 0.11
        continue
      }
      const w = 0.03 + rand() * 0.036
      const h = 0.23 + rand() * 0.14
      if (rand() < 0.13) { x += 0.12; continue }
      out.push([[x + w / 2, y + 0.024 + h / 2, 0.22], [w, h, 0.2], colours[Math.floor(rand() * colours.length)], [0, 0, rand() < 0.15 ? 0.14 : 0]])
      x += w + 0.005
    }
  }
  return out
})()

const COATS: Piece[] = [
  [[0, 1.66, 0.12], [1.05, 0.1, 0.04], '#6b432b'],
  ...[-0.36, 0, 0.36].map((x): Piece => [[x, 1.64, 0.17], [0.03, 0.03, 0.1], '#c79a4b']),
  [[-0.36, 1.3, 0.19], [0.3, 0.68, 0.13], '#3f5d6b'],
  [[0.36, 1.42, 0.18], [0.14, 0.44, 0.07], '#b23a34'],
]

/** Sculpted 3D bevelled fieldstones textured with /hollow/rock.webp + rock-n.webp. */
function FireplaceStones({ rockMat }: { rockMat: THREE.Material }) {
  const stoneGeo = useMemo(() => {
    const rand = mulberry32(31)
    const parts: THREE.BufferGeometry[] = []
    const shades = ['#8d857e', '#76706d', '#a2968a', '#686362', '#95897e']

    const makeStone = (x: number, y: number, z: number, sx: number, sy: number, sz: number, rz = 0) => {
      const g = roundedBoxGeometry(sx, sy, sz, Math.min(0.045, sx * 0.24, sy * 0.24, sz * 0.24), 2)
      const pos = g.attributes.position as THREE.BufferAttribute
      const uv = g.attributes.uv as THREE.BufferAttribute
      const ox = rand() * 2
      const oy = rand() * 2
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i)
        const vy = pos.getY(i)
        const vz = pos.getZ(i)
        const bump = 1 + 0.06 * Math.sin(vx * 18 + ox) * Math.cos(vy * 16 + oy)
        pos.setXYZ(i, vx * bump, vy * bump, vz * bump)
        uv.setXY(i, (vx + vz) * 1.15 + ox, (vy + vz * 0.4) * 1.15 + oy)
      }
      g.computeVertexNormals()
      g.rotateZ(rz)
      g.translate(x, y, z)
      parts.push(addVertexColor(g, shades[Math.floor(rand() * shades.length)]))
    }

    // Surround piers & chimney breast up to ceiling
    for (let y = 0.12; y < ROOM.height; y += 0.22) {
      for (let x = -0.94; x <= 0.94; x += 0.3) {
        const inside = Math.abs(x) < 0.47 && y < 1.08
        const narrow = y > 1.5 && Math.abs(x) > 0.68
        if (inside || narrow) continue
        makeStone(
          x + (rand() - 0.5) * 0.045,
          y + (rand() - 0.5) * 0.025,
          0.22 + (rand() - 0.5) * 0.05,
          0.3 + rand() * 0.05,
          0.21 + rand() * 0.03,
          0.46,
          (rand() - 0.5) * 0.08,
        )
      }
    }
    // Raised bevelled hearthstones apron
    for (let x = -0.94; x <= 0.94; x += 0.32) {
      makeStone(x, 0.065, 0.68, 0.31, 0.11, 0.52, (rand() - 0.5) * 0.04)
    }
    return mergeGeometries(parts)
  }, [])

  useLayoutEffect(() => () => stoneGeo.dispose(), [stoneGeo])
  return <mesh geometry={stoneGeo} material={rockMat} castShadow receiveShadow />
}

/** Two stockings pinned underneath the fireplace mantel labeled Maggi & Nick. */
function Stockings() {
  const maggiTag = useMemo(() => makeStockingTagTexture('Maggi', '#9e2b2b'), [])
  const nickTag = useMemo(() => makeStockingTagTexture('Nick', '#2c5848'), [])
  const swayRefs = useRef<(THREE.Group | null)[]>([])

  const mats = useMemo(
    () => ({
      maggiBody: storybook({ color: '#9c2c2c', roughness: 0.96, rim: 0.16 }),
      maggiTrim: storybook({ color: '#f0e3cb', roughness: 0.95, rim: 0.14 }),
      nickBody: storybook({ color: '#2e5747', roughness: 0.96, rim: 0.16 }),
      nickTrim: storybook({ color: '#e8dbc2', roughness: 0.95, rim: 0.14 }),
      brass: storybook({ color: '#caa04f', roughness: 0.32, metalness: 0.58, rim: 0.3 }),
      maggiLabel: new THREE.MeshStandardMaterial({ color: '#ffffff', map: maggiTag ?? undefined, roughness: 0.85 }),
      nickLabel: new THREE.MeshStandardMaterial({ color: '#ffffff', map: nickTag ?? undefined, roughness: 0.85 }),
    }),
    [maggiTag, nickTag],
  )

  useLayoutEffect(
    () => () => {
      maggiTag?.dispose()
      nickTag?.dispose()
      mats.maggiLabel.dispose()
      mats.nickLabel.dispose()
    },
    [maggiTag, nickTag, mats],
  )

  useFrame(({ clock }) => {
    const t = clock.elapsedTime
    swayRefs.current.forEach((g, i) => {
      if (!g) return
      g.rotation.z = 0.025 * Math.sin(t * 1.45 + i * 1.9)
      g.rotation.x = 0.015 * Math.cos(t * 1.15 + i * 1.3)
    })
  })

  const items = [
    { x: -0.7, body: mats.maggiBody, trim: mats.maggiTrim, label: mats.maggiLabel },
    { x: 0.7, body: mats.nickBody, trim: mats.nickTrim, label: mats.nickLabel },
  ]

  return (
    <group>
      {items.map((s, idx) => (
        <group
          key={idx}
          ref={(el) => { swayRefs.current[idx] = el }}
          position={[s.x, 1.37, 0.56]}
        >
          {/* Brass hanger pin */}
          <mesh geometry={geo.sphere(10)} material={mats.brass} position={[0, 0.015, -0.02]} scale={0.016} />
          {/* Knit cuff + labeled front plaque */}
          <mesh geometry={geo.softBox(0.24)} material={s.trim} position={[0, -0.045, 0]} scale={[0.135, 0.088, 0.078]} castShadow />
          <mesh geometry={geo.plane()} material={s.label} position={[0, -0.045, 0.042]} scale={[0.125, 0.068, 1]} />
          {/* Stocking leg, heel, and toe */}
          <mesh geometry={geo.softBox(0.26)} material={s.body} position={[0, -0.175, 0]} scale={[0.115, 0.2, 0.066]} castShadow />
          <mesh geometry={geo.sphere(12)} material={s.trim} position={[-0.01, -0.275, 0]} scale={[0.11, 0.095, 0.068]} />
          <mesh geometry={geo.softBox(0.28)} material={s.body} position={[0.048, -0.295, 0]} rotation={[0, 0, -0.28]} scale={[0.15, 0.088, 0.066]} castShadow />
          <mesh geometry={geo.sphere(12)} material={s.trim} position={[0.112, -0.312, 0]} scale={[0.062, 0.082, 0.064]} />
        </group>
      ))}
    </group>
  )
}

export function CabinRoom({ open, bookPickedUp }: { open: React.MutableRefObject<number>; bookPickedUp: boolean }) {
  const hollow = useHollowBundle()

  const floorTextures = useMemo(() => makeFloorTextures(), [])
  const rugTexture = useMemo(() => makeRugTexture(), [])

  const mats = useMemo(() => {
    const barkBase = storybook({ color: '#ffffff', vertexColors: true, roughness: 0.9, rim: 0.1, gradient: 0.14 })
    const barkMat = hollow ? barkBase.clone() : barkBase
    if (hollow) {
      barkMat.onBeforeCompile = barkBase.onBeforeCompile
      barkMat.customProgramCacheKey = barkBase.customProgramCacheKey
      barkMat.map = hollow.textures.bark
      barkMat.normalMap = hollow.textures.barkN
      barkMat.normalScale = new THREE.Vector2(0.85, 0.85)
      barkMat.needsUpdate = true
    }

    const rockBase = storybook({ color: '#ffffff', vertexColors: true, roughness: 0.94, rim: 0.12, gradient: 0.18 })
    const rockMat = hollow ? rockBase.clone() : rockBase
    if (hollow) {
      rockMat.onBeforeCompile = rockBase.onBeforeCompile
      rockMat.customProgramCacheKey = rockBase.customProgramCacheKey
      rockMat.map = hollow.textures.rock
      rockMat.normalMap = hollow.textures.rockN
      rockMat.normalScale = new THREE.Vector2(0.95, 0.95)
      rockMat.needsUpdate = true
    }

    const floorMat = new THREE.MeshStandardMaterial({
      color: '#cfa174',
      map: floorTextures?.map ?? undefined,
      bumpMap: floorTextures?.bumpMap ?? undefined,
      bumpScale: 0.012,
      roughness: 0.62,
    })

    const rugMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      map: rugTexture ?? undefined,
      roughness: 0.98,
    })

    return {
      barkMat,
      ownsBark: Boolean(hollow),
      rockMat,
      ownsRock: Boolean(hollow),
      floorMat,
      rugMat,
      fringe: storybook({ color: '#ddd0b7', roughness: 1, rim: 0.08 }),
      sideTable: storybook({ color: '#6b432a', roughness: 0.86, rim: 0.15 }),
      bookCover: storybook({ color: '#8a2f32', roughness: 0.72, rim: 0.22 }),
      bookPages: storybook({ color: '#efe3ca', roughness: 0.9, rim: 0.08 }),
      bookGold: storybook({ color: '#d7a44a', roughness: 0.35, metalness: 0.5, rim: 0.25 }),
    }
  }, [hollow, floorTextures, rugTexture])

  useLayoutEffect(
    () => () => {
      if (mats.ownsBark) mats.barkMat.dispose()
      if (mats.ownsRock) mats.rockMat.dispose()
      mats.floorMat.dispose()
      mats.rugMat.dispose()
      floorTextures?.map.dispose()
      floorTextures?.bumpMap.dispose()
      rugTexture?.dispose()
    },
    [mats, floorTextures, rugTexture],
  )

  const win = useMemo<Piece[]>(() => {
    const { x, width: w, low, high } = WINDOW
    const mid = (low + high) / 2
    const c = '#e2d6c2'
    return [
      [[x, low - 0.13, 0.03], [w + 0.16, 0.2, 0.12], '#7a4e32'],
      [[x, low - 0.03, 0.08], [w + 0.32, 0.07, 0.28], c], [[x, high + 0.04, 0.05], [w + 0.22, 0.1, 0.2], c],
      [[x - w / 2 - 0.04, mid, 0.05], [0.1, high - low, 0.2], c], [[x + w / 2 + 0.04, mid, 0.05], [0.1, high - low, 0.2], c],
      [[x - w / 6, mid, 0], [0.035, high - low, 0.06], c], [[x + w / 6, mid, 0], [0.035, high - low, 0.06], c], [[x, mid, 0], [w, 0.035, 0.06], c],
    ]
  }, [])
  const curtains = useMemo<Piece[]>(() => {
    const { x, width: w, low, high } = WINDOW
    return [-1, 1].flatMap((s) => Array.from({ length: 4 }, (_, i): Piece => [
      [x + s * (w / 2 + 0.1 - i * 0.055), (low + high) / 2 - 0.02, 0.15 + (i % 2) * 0.025], [0.07, high - low + 0.2, 0.05], i % 2 ? '#b24a3e' : '#9c3f36',
    ]))
  }, [])

  return (
    <>
      {/* Textured wide-plank oak cabin floor */}
      <mesh
        geometry={geo.box()}
        material={mats.floorMat}
        position={[0, 0.02, 0]}
        scale={[ROOM.x * 2 + 0.1, 0.04, ROOM.z * 2 + 0.1]}
        receiveShadow
      />
      <Ceiling barkMat={mats.barkMat} />

      <Wall side="north">
        <Logs length={ROOM.x * 2} openings={NORTH_OPEN} seed={1} barkMat={mats.barkMat} />
        <group position={[WINDOW.x, (WINDOW.low + WINDOW.high) * 0.5, -0.06]}>
          <Storm size={[WINDOW.width, WINDOW.high - WINDOW.low]} />
        </group>
        <Pieces of={win} cast={false} />
        <Pieces of={curtains} shape="soft" cast={false} />
        <group position={[0, 0, ROOM.z]}>
          <Pieces of={SHELVES} />
          <Pieces of={SHELVED} shape="can" />
          {/* Window sill candle & moose figurine on shelf */}
          <CandleCluster
            seed={11}
            candles={[{ pos: [WINDOW.x - 0.62, WINDOW.low + 0.005, -ROOM.z + 0.16], height: 0.13, radius: 0.024, light: true, intensity: 0.86, distance: 3.1 }]}
          />
          <ReindeerFigurine position={[-1.42, 1.94, -ROOM.z + 0.2]} rotation={0.4} scale={0.68} color="#5b3822" />
        </group>
        {/* Lived-in kitchen wall accents */}
        <KitchenPotRack position={[2.46, 1.94, 0.12]} />
        <WallSpiceShelf position={[3.78, 1.54, 0.12]} />
        <FramedPainting position={[3.78, 2.16, 0.12]} size={[0.38, 0.46]} kind="botanical" />
        <FramedPainting position={[-2.44, 1.88, 0.12]} size={[0.48, 0.42]} kind="cabin" />
      </Wall>

      {/* South wall: upper logs cull when camera exits south, while solid door & lower wall stay visible */}
      <group position={[0, 0, ROOM.z]} rotation={[0, Math.PI, 0]}>
        <Logs length={ROOM.x * 2} openings={SOUTH_OPEN} seed={2} barkMat={mats.barkMat} splitBelow={0.52} />
      </group>
      <SouthWallDecor />
      <Door open={open} />

      <Wall side="east">
        <Logs length={ROOM.z * 2} openings={NONE} seed={3} barkMat={mats.barkMat} />
        <Pieces of={BOOKCASE} />
        {/* Interactive book sitting on the waist-height shelf until Maggi picks it up */}
        {!bookPickedUp ? (
          <group position={[BOOKSHELF.z + 0.02, 1.15, 0.25]} rotation={[0, 0, -0.14]}>
            <mesh geometry={geo.box()} material={mats.bookCover} scale={[0.042, 0.24, 0.18]} castShadow />
            <mesh geometry={geo.box()} material={mats.bookPages} position={[0.002, 0, -0.004]} scale={[0.032, 0.228, 0.168]} />
            <mesh geometry={geo.box()} material={mats.bookGold} position={[0, 0.05, 0.091]} scale={[0.036, 0.015, 0.006]} />
          </group>
        ) : null}
        <CandleCluster
          seed={23}
          candles={[
            { pos: [BOOKSHELF.z + 0.44, 1.545, 0.24], height: 0.1, radius: 0.024, light: true, intensity: 1.12, distance: 3.7 },
            { pos: [BOOKSHELF.z - 0.5, 1.065, 0.26], height: 0.08, radius: 0.021 },
          ]}
        />
        <ReindeerFigurine position={[BOOKSHELF.z - 0.45, 1.545, 0.24]} rotation={-0.6} scale={0.78} color="#8c5a34" />
        <group position={[2.25, 0, 0]}>
          <Pieces of={COATS} shape="soft" />
        </group>
        <FramedPainting position={[-2.02, 1.72, 0.12]} size={[0.88, 0.66]} kind="autumn" />
        <VintageWallClock position={[1.14, 1.78, 0.12]} />
        <CrossedSnowshoes position={[3.16, 1.56, 0.12]} />
      </Wall>

      <Wall side="west">
        <Logs length={ROOM.z * 2} openings={NONE} seed={4} barkMat={mats.barkMat} />
        {/* In west wall space +X is room north (-Z), +Z is room east (+X). */}
        <group position={[-FIRE.z, 0, 0]}>
          <FireplaceStones rockMat={mats.rockMat} />
          <Pieces of={HEARTH_PLAIN} />
          <Pieces of={HEARTH_ROUND} shape="can" />
          <Stockings />
          <MoosePlaque position={[0, 2.04, 0.44]} />
          <ReindeerFigurine position={[-0.42, 1.5, 0.36]} rotation={0.5} scale={0.85} color="#764928" />
          <ReindeerFigurine position={[0.42, 1.5, 0.36]} rotation={-0.45} scale={0.78} color="#c29248" />
          <CandleCluster
            seed={3}
            candles={[
              { pos: [-0.94, 1.5, 0.38], height: 0.18, radius: 0.028, light: true, intensity: 1.45, distance: 4.4 },
              { pos: [-0.78, 1.5, 0.34], height: 0.11, radius: 0.025 },
              { pos: [0.82, 1.5, 0.35], height: 0.13, radius: 0.025 },
              { pos: [0.96, 1.5, 0.39], height: 0.19, radius: 0.028 },
            ]}
          />
        </group>
        <FramedPainting position={[1.18, 1.8, 0.12]} size={[0.88, 0.64]} kind="mountain" />
        <WallSpiceShelf position={[-2.68, 1.46, 0.12]} mugs />
        <FramedPainting position={[-2.68, 2.08, 0.12]} size={[0.46, 0.56]} kind="botanical" />
      </Wall>

      {/* Outside the wall group so the firelight never flickers out with wall culling */}
      <group position={[-ROOM.x, 0, FIRE.z]} rotation={[0, Math.PI / 2, 0]}>
        <Fire />
      </group>

      <Pieces of={FITTED} />
      <Pieces of={CROCKERY} shape="can" />

      {/* Plush woven area rug in the sitting area */}
      <group position={[-2.05, 0.047, 1.35]} rotation={[0, 0.12, 0]}>
        <mesh geometry={geo.box()} material={mats.rugMat} scale={[3.15, 0.014, 2.35]} receiveShadow />
        {[-1.59, 1.59].map((fx) => (
          <mesh key={fx} geometry={geo.box()} material={mats.fringe} position={[fx, -0.002, 0]} scale={[0.06, 0.008, 2.32]} receiveShadow />
        ))}
      </group>

      {/* Fireside armchair + side table + coffee table with drawing */}
      <group position={[CHAIR.x, 0, CHAIR.z]} rotation={[0, CHAIR.facing, 0]}>
        <Pieces of={ARMCHAIR} shape="soft" />
      </group>
      <group position={[-0.22, 0.04, 2.42]}>
        <mesh geometry={geo.cylinder(16)} material={mats.sideTable} position={[0, 0.46, 0]} scale={[0.46, 0.036, 0.46]} castShadow receiveShadow />
        <mesh geometry={geo.cylinder(10)} material={mats.sideTable} position={[0, 0.23, 0]} scale={[0.08, 0.46, 0.08]} castShadow />
        <mesh geometry={geo.cylinder(14)} material={mats.sideTable} position={[0, 0.02, 0]} scale={[0.3, 0.04, 0.3]} receiveShadow />
        <CandleCluster
          seed={31}
          candles={[{ pos: [0.04, 0.478, -0.04], height: 0.13, radius: 0.03, light: true, intensity: 1.2, distance: 4.1 }]}
        />
        <ReindeerFigurine position={[-0.08, 0.478, 0.06]} rotation={-2.2} scale={0.7} color="#744b2c" />
      </group>
      <CoffeeTable />

      {/* Corner Christmas tree + presents */}
      <ChristmasTree />

      {/* Kitchen island candles lighting the toast workspace (overhead floodlights kept OFF) */}
      <CandleCluster
        seed={43}
        candles={[
          { pos: [ISLAND.x + 0.88, ISLAND.top, ISLAND.z + 0.18], height: 0.15, radius: 0.028, light: true, intensity: 1.75, distance: 4.7 },
          { pos: [ISLAND.x + 0.78, ISLAND.top, ISLAND.z + 0.12], height: 0.095, radius: 0.024 },
          { pos: [ISLAND.x - 0.86, ISLAND.top, ISLAND.z + 0.18], height: 0.12, radius: 0.025 },
        ]}
      />

      <StringLights />

      {/* Unlit rustic iron pendant lamp above the island (turned off for dim candlelit mood) */}
      <mesh geometry={geo.cylinder(6)} material={storybook({ color: '#2a2420', rim: 0 })} position={[ISLAND.x, ROOM.height - 0.45, ISLAND.z]} scale={[0.012, 0.9, 0.012]} />
      <mesh geometry={geo.cone(24)} material={storybook({ color: '#5c2622', roughness: 0.55, side: THREE.DoubleSide, rim: 0.12 })} position={[ISLAND.x, ROOM.height - 0.92, ISLAND.z]} scale={[0.42, 0.2, 0.42]} />

      {/* Subtle cool blue moonlight spill from the frosted storm window */}
      <pointLight color="#7ba4ea" intensity={0.44} distance={3.5} decay={2} position={[WINDOW.x, 1.85, -ROOM.z + 0.55]} />

      <DoorSnow open={open} />
      <CabinAtmosphere />
    </>
  )
}
