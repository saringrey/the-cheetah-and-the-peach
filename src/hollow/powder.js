import * as T from 'three'
import { height, path } from './forest.js'
import { clearing } from './clearing.js'
import { surface } from './light.js'

const { sin, cos, abs, max, min } = Math
const { smoothstep, lerp } = T.MathUtils

// The strip of forest that has deep snow: the trail, the clearing and a margin.
const AREA = { x: -9, z: -33, w: 24, d: 48 }
/** The patch of it drawn around her, and the size of one cell. */
const PATCH = 15.36
const CELLS = 384
const CELL = PATCH / CELLS

/** Metres of loose snow on the ground. Less where the trail runs. */
export function depthAt(x, z) {
  const off = abs(x - path(z))
  const drifts = 0.5 + 0.28 * sin(x * 1.13 + z * 0.61) + 0.22 * sin(z * 1.57 - x * 0.83)
  const trail = 0.145 + 0.05 * drifts
  const wild = 0.2 + 0.11 * drifts
  const deep = lerp(trail, wild, smoothstep(off, 0.7, 1.9))
  // Shovelled, more or less, in front of the door.
  return lerp(deep, 0.1 + 0.03 * drifts, smoothstep(clearing(x, z), 0.1, 0.95))
}
export const snowTop = (x, z) => height(x, z) + depthAt(x, z)

/**
 * Deep snow she can really walk through. A fine mesh follows her and takes its
 * height from two maps: the lie of the snow, and where boots have been. Both
 * boots are pressed into the second map on every frame, so they leave holes,
 * raised rims and, when a foot drags, a furrow.
 */
export function snowpack(scene, renderer, tex) {
  const nx = AREA.w * 8
  const nz = AREA.d * 8
  const land = new Uint16Array(nx * nz * 2)
  for (let j = 0, k = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const x = AREA.x + ((i + 0.5) / nx) * AREA.w
      const z = AREA.z + ((j + 0.5) / nz) * AREA.d
      land[k++] = T.DataUtils.toHalfFloat(height(x, z))
      land[k++] = T.DataUtils.toHalfFloat(depthAt(x, z))
    }
  }
  const lie = new T.DataTexture(land, nx, nz, T.RGFormat, T.HalfFloatType)
  lie.magFilter = lie.minFilter = T.LinearFilter
  lie.needsUpdate = true

  const trod = new T.WebGLRenderTarget(AREA.w * 85, AREA.d * 85, {
    format: T.RGFormat, depthBuffer: false, minFilter: T.LinearFilter, magFilter: T.LinearFilter,
  })
  const extra = {
    lie: { value: lie },
    trod: { value: trod.texture },
    area: { value: new T.Vector4(AREA.x, AREA.z, 1 / AREA.w, 1 / AREA.d) },
    powder: { value: tex.snow },
    powderN: { value: tex['snow-n'] },
  }
  const material = surface('SNOWPACK', tex.snow, tex['snow-n'], undefined, extra)
  const mesh = new T.Mesh(new T.PlaneGeometry(PATCH, PATCH, CELLS, CELLS).rotateX(-Math.PI / 2), material)
  mesh.frustumCulled = false
  scene.add(mesh)

  // ── the boots ──────────────────────────────────────────────────────────
  const most = 400
  const corner = new Float32Array(most * 4 * 2)
  const local = new Float32Array(most * 4 * 3)
  const index = []
  for (let i = 0; i < most; i++) index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3)
  const stamps = new T.BufferGeometry()
  stamps.setIndex(index)
  const place = new T.BufferAttribute(corner, 2)
  const boot = new T.BufferAttribute(local, 3)
  // three wants a `position`; the shader only reads these two.
  stamps.setAttribute('position', new T.BufferAttribute(new Float32Array(most * 12), 3))
  stamps.setAttribute('place', place)
  stamps.setAttribute('boot', boot)
  const press = new T.Mesh(stamps, new T.ShaderMaterial({
    depthTest: false, depthWrite: false, side: T.DoubleSide, transparent: true,
    blending: T.CustomBlending, blendEquation: T.MaxEquation, blendSrc: T.OneFactor, blendDst: T.OneFactor,
    vertexShader: `
      attribute vec2 place;
      attribute vec3 boot;
      varying vec3 at;
      void main(){ at=boot; gl_Position=vec4(place*2.-1.,0.,1.); }`,
    fragmentShader: `
      varying vec3 at;
      void main(){
        // A narrow waist between the heel and the ball of the foot.
        float along=clamp(at.y,-.045,.105);
        float wide=mix(.04,.05,smoothstep(0.,.1,along));
        float d=length(at.xy-vec2(0.,along))-wide;
        gl_FragColor=vec4(at.z*(1.-smoothstep(-.006,.03,d)),min(1.,at.z*1.4)*(1.-smoothstep(.0,.13,d)),0.,1.);
      }`,
  }))
  press.frustumCulled = false
  const pressing = new T.Scene().add(press)
  const eye = new T.Camera()
  let count = 0
  /** Press a boot pointing along `angle`, `deep` 0..1 of the way down. */
  function stamp(x, z, angle, deep) {
    if (count >= most || deep <= 0.01) return
    const s = sin(angle)
    const c = cos(angle)
    const half = 0.22
    for (let k = 0; k < 4; k++) {
      const u = k & 1 ? half : -half
      const v = (k & 2 ? half : -half) + 0.03
      corner[(count * 4 + k) * 2] = (x + u * c - v * s - AREA.x) / AREA.w
      corner[(count * 4 + k) * 2 + 1] = (z - u * s - v * c - AREA.z) / AREA.d
      local.set([u, v, min(1, deep)], (count * 4 + k) * 3)
    }
    count++
  }
  let fresh = true
  function flush() {
    if (!count && !fresh) return
    const before = renderer.getRenderTarget()
    renderer.setRenderTarget(trod)
    if (fresh) {
      renderer.setClearColor(0, 0)
      renderer.clear()
      fresh = false
    }
    if (count) {
      stamps.setDrawRange(0, count * 6)
      place.needsUpdate = boot.needsUpdate = true
      const auto = renderer.autoClear
      renderer.autoClear = false
      renderer.render(pressing, eye)
      renderer.autoClear = auto
      count = 0
    }
    renderer.setRenderTarget(before)
  }

  const eased = (n) => Math.round(n / CELL) * CELL
  return {
    stamp,
    clear() {
      count = 0
      fresh = true
    },
    /** Press both of her boots where they are, then draw around `x, z`. */
    walk(actor) {
      const p = actor.root.position
      const a = actor.root.rotation.y
      for (const f of actor.feet) {
        const x = p.x + f.x * cos(a) + f.z * sin(a)
        const z = p.z - f.x * sin(a) + f.z * cos(a)
        const deep = depthAt(x, z)
        stamp(x, z, a, (deep - (p.y + f.y - 0.066 - height(x, z))) / max(0.03, deep))
      }
    },
    centre(x, z) {
      mesh.position.set(eased(x), 0, eased(z))
      flush()
    },
  }
}
