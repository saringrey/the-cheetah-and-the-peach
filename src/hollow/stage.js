import * as T from 'three'
import { atmosphere, uniforms } from './light.js'
import { glitter } from './glitter.js'
import { forest, height, path } from './forest.js'
import { player } from './player.js'
import { depthAt, snowpack, snowTop } from './powder.js'
import { gusts } from './storm.js'
import { robin } from './robin.js'
import { cabin } from './cabin.js'
import { sprites } from './sprites.js'
import { CABIN } from './clearing.js'

const { sin, cos, PI, max, min, hypot, atan2 } = Math
const { lerp, clamp, smoothstep, smootherstep } = T.MathUtils
const v = (...p) => new T.Vector3(...p)

/** Her walk home: metres per second, and how near things wake. */
export const ARRIVAL = { pace: 1.1, hurry: 1.75, lantern: 6.4, cabin: 8.6, door: 1.7 }
const DUSK = 0.8
const START = -24.7
/** The trail lanterns she wakes on the way, in order. */
const TRAIL = [1, 0]
/** The storm drives across her path and into her face. */
const WIND = { x: 0.8, y: -0.1, z: -0.6 }
/** Seconds for the gust that carries the menu away, and to blow itself out. */
const GUST = { rise: 0.8, clear: 2.1 }
/**
 * One renderer for everything that happens outside the cabin: the picture
 * behind the menu, and the first level, the walk home through the storm. It is
 * built once and stands still while the story plays, because the forest is
 * expensive to grow.
 */
export async function createStage(base) {
  const renderer = new T.WebGLRenderer({ antialias: false })
  const canvas = renderer.domElement
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(50, 1, 0.035, 38)
  const draw = atmosphere(renderer, camera)
  const world = await forest(scene, base)
  const home = cabin(scene, world, base)
  const actor = player(scene, camera, [...world.blockers, ...home.blockers], snowTop)
  const snow = snowpack(scene, renderer, world.tex)
  actor.root.visible = false
  const spray = sprites(draw.depth, draw.size, 2400)
  draw.overlay.add(spray.points)

  // ── the trail, from deep in the trees to the doorstep ────────────────────
  const girl = actor.root
  const seat = home.toWorld(0.3, 3.2)
  const doorstep = home.toWorld(0.9, 3.15)
  const track = []
  for (let z = START; z < 4.5; z += 1.4) track.push(v(path(z) + 0.12, 0, z))
  track.push(v(0.5, 0, 6.2), doorstep)
  const route = new T.CatmullRomCurve3(track, false, 'centripetal')
  route.arcLengthDivisions = 400
  const length = route.getLength()
  const at = (s) => {
    const p = route.getPointAt(clamp(s / length, 0, 1))
    p.y = height(p.x, p.z)
    return p
  }
  const heading = (s) => {
    const d = route.getTangentAt(clamp(s / length, 0, 1))
    return atan2(-d.x, -d.z)
  }
  // Wide enough to wander, narrow enough never to lose the cabin.
  const fence = (p) => {
    p.z = clamp(p.z, START - 0.6, doorstep.z)
    const centre = p.z < 4.5 ? path(p.z) : lerp(path(4.5), 0.8, smoothstep(p.z, 4.5, 6))
    const half = lerp(1.7, 2.6, smoothstep(p.z, 3, 6))
    p.x = clamp(p.x, centre - half, centre + half)
  }

  /** The trail she leaves when nobody walked it. */
  function tread() {
    for (let d = 0, i = 0; d < length - 0.5; d += 0.5, i++) {
      const p = at(d)
      const a = heading(d)
      const side = (i % 2 ? 1 : -1) * 0.055
      snow.stamp(p.x + cos(a) * side, p.z - sin(a) * side, a + 0.06 * sin(i * 2.3), 0.85 + 0.15 * sin(i * 1.7))
    }
  }

  const above = (p) => p.clone().add(v(-0.1, 0.5, -0.34))
  const lit = TRAIL.map((i) => above(uniforms.lamps.value[i]))
  const litCabin = above(home.lamp)
  const bird = robin()
  scene.add(bird.root)
  const perch = home.perch
  /** The robin keeps a few steps ahead of her. */
  const flight = (s, time) => {
    const p = at(min(length - 1.4, s + 3.1 + 0.6 * sin(time * 0.9)))
    p.x += 0.34 * sin(time * 1.7)
    p.y += 1.72 + 0.2 * sin(time * 2.6)
    return p
  }
  const shine = glitter(at, length)

  // ── snow kicked up by her boots, and glitter behind the robin ──────────────
  const flecks = []
  const emit = (p, speed, life, size, tint, glow) => {
    if (flecks.length > 420) flecks.shift()
    flecks.push({
      p: p.clone(), life, age: 0, size, tint, glow,
      v: v((Math.random() - 0.5) * speed, Math.random() * speed, (Math.random() - 0.5) * speed),
    })
  }
  function particles(time, dt, fire) {
    for (let i = flecks.length - 1; i >= 0; i--) {
      const f = flecks[i]
      f.age += dt
      if (f.age > f.life) {
        flecks.splice(i, 1)
        continue
      }
      f.v.y -= dt * (f.glow ? 0.35 : 2.4)
      if (!f.glow) f.v.addScaledVector(uniforms.wind.value, dt * 0.5)
      f.p.addScaledVector(f.v, dt)
      const fade = (1 - f.age / f.life) ** 1.5
      const shimmer = f.glow ? 0.6 + 0.4 * sin(time * 19 + i * 2.4) : 1
      spray.put(f.p.x, f.p.y, f.p.z, f.size, ...f.tint, fade * shimmer, f.glow)
    }
    const dim = lerp(1, 0.5, uniforms.dusk.value)
    // Loose snow skating over the drifts, in long low sheets.
    const storm = uniforms.storm.value
    const gone = uniforms.blown.value
    for (let i = 0; storm > 0.05 && i < 46; i++) {
      const wrap = (n, size) => (((n % size) + size) % size) - size / 2
      const x = camera.position.x + wrap(i * 7.31 + gone.x * 0.9 - camera.position.x, 15)
      const z = camera.position.z + wrap(i * 4.17 + gone.z * 0.9 - camera.position.z, 15)
      const far = hypot(x - camera.position.x, z - camera.position.z)
      const a = storm * (0.05 + 0.13 * set.gust) * smoothstep(far, 1.6, 3.4) * (1 - smoothstep(far, 5.4, 7.4))
      spray.put(x, height(x, z) + 0.2 + 0.16 * sin(i * 2.7 + time), z, 0.7 + 0.5 * sin(i * 1.9), dim * 0.86, dim * 0.95, dim * 1.15, a)
    }
    // Layered chimney woodsmoke plume: warm ember-lit flue core curling into silver winter haze.
    for (let i = 0; i < 44; i++) {
      const age = (time * 0.078 + i / 44) % 1
      const swirl = 0.18 * sin(age * 10 + i * 1.7 + time * 0.42) * (0.35 + age)
      const x = home.chimney.x - 1.75 * age * age + uniforms.storm.value * 2.4 * age + swirl
      const y = home.chimney.y + 3.05 * age - 0.38 * age * age
      const z = home.chimney.z + 0.22 * cos(i * 2.9 + age * 6.5 + time * 0.25) * (0.4 + age)
      const a = fire * 0.38 * smoothstep(age, 0, 0.09) * (1 - age) ** 1.35
      const warm = 0.44 * Math.exp(-age * 9.5)
      spray.put(x, y, z, 0.22 + 1.15 * age, dim * 0.82 + warm, dim * 0.86 + warm * 0.56, dim * 0.98 + warm * 0.16, a)
    }
    // Subtle translucent moonlit hearth-smoke & frost-haze veil drifting low over the clearing snowdrifts.
    if (mode === 'menu') {
      for (let i = 0; i < 16; i++) {
        const u = (time * 0.045 + i / 16) % 1
        const hx = CABIN.x - 5.2 + u * 10.4
        const hz = CABIN.z - 2.4 - (i % 4) * 1.85 + 0.45 * sin(time * 0.32 + i * 2.1)
        const hy = height(hx, hz) + 0.32 + 0.14 * sin(i * 1.9 + time * 0.4)
        const env = smoothstep(u, 0, 0.2) * (1 - smoothstep(u, 0.8, 1))
        const warmBias = 1 - smoothstep(hypot(hx - CABIN.x, hz - (CABIN.z - 2.4)), 1.5, 4.5)
        spray.put(
          hx,
          hy,
          hz,
          1.35 + 0.45 * sin(i * 2.7),
          dim * 0.78 + warmBias * 0.26,
          dim * 0.86 + warmBias * 0.16,
          dim * 1.04 - warmBias * 0.08,
          0.085 * env * fire,
        )
      }
    }
  }

  // ── cameras ──────────────────────────────────────────────────────────────
  const floor = height(CABIN.x, CABIN.z)
  const doorTarget = home.toWorld(0.98, 2.58)
  const doorMidEye = home.toWorld(1.22, 3.65)
  doorMidEye.y = floor + 1.44
  const doorFinalEye = home.toWorld(1.0, 2.52)
  doorFinalEye.y = floor + 1.26
  const foyerLook = home.toWorld(0.98, 0.72)
  foyerLook.y = floor + 1.1
  const doorThreshold = home.toWorld(0.98, 1.85)
  doorThreshold.y = floor + 0.95
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 }
  const eye = v()
  const menuShot = (time) => {
    const wide = clamp((camera.aspect - 0.7) / 0.75, 0, 1)
    const e = home.toWorld(lerp(0.2, -0.62, wide) + 0.1 * sin(time * 0.17) + pointer.x * 0.22, 10.3)
    e.y = floor + 1.16 + 0.04 * sin(time * 0.23) - pointer.y * 0.1
    const l = home.toWorld(lerp(0.3, -1.82, wide) + pointer.x * 0.06, 1.5)
    l.y = floor + lerp(2.6, 1.72, wide)
    return { e, l, fov: lerp(62, 46.5, wide) }
  }

  const set = { gust: 0 }
  let mode = 'idle'
  // The gust between the menu and the storm: seconds since it rose, or -1.
  let sweep = -1
  let woken = 99
  const power = uniforms.power.value
  const flicker = (t) => (t < 0 ? 0 : clamp(t * 2.4, 0, 1) * (t < 0.5 ? 0.65 + 0.35 * sin(t * 70) : 1))

  // Seconds since each thing happened; -1 until it has.
  const walkUp = { t: 0, go: -1, s: 0, lamps: TRAIL.map(() => -1), cabin: -1, door: -1, steer: 9 }

  function sparkle(p, n, speed, life) {
    for (let i = 0; i < n; i++) emit(p, speed, life * (0.6 + 0.6 * Math.random()), 0.035 + Math.random() * 0.05, i % 3 ? [1, 0.7, 0.36] : [1, 0.92, 0.78], i % 4 ? 1 : 2)
  }

  /** Wind for this frame. `strength` 0 is a still evening, 1 the storm. */
  function weather(dt, strength) {
    const time = uniforms.time.value
    set.gust = gusts(time)
    uniforms.storm.value = strength
    const speed = strength * (2 + 5.2 * set.gust)
    // It backs and veers, so the snow whirls instead of falling like rain.
    const veer = 0.55 * sin(time * 0.31) + 0.22 * sin(time * 1.07 + 1)
    const { wind, blown } = uniforms
    wind.value.set(WIND.x * cos(veer) + WIND.z * sin(veer), WIND.y, WIND.z * cos(veer) - WIND.x * sin(veer)).multiplyScalar(speed)
    blown.value.addScaledVector(wind.value, dt)
  }

  /** Lamps, windows, smoke and every drifting light, for either picture. */
  function lights(dt, { lamps, cabin, door = -1, near, strength }) {
    const time = uniforms.time.value
    uniforms.dusk.value = DUSK
    const storm = uniforms.storm.value
    uniforms.aurora.value = (0.36 + 0.16 * smoothstep(cabin, 0, 5)) * (1 - smoothstep(storm, 0.25, 0.65))
    uniforms.swell.value = door < 0 ? 0 : smootherstep(door, 0.14, 2.1)
    uniforms.mist.value = lerp(0.85, 0.5, smoothstep(cabin, -2, 3)) + storm * (0.5 + 0.45 * set.gust)
    TRAIL.forEach((i, k) => { power[i] = flicker(lamps[k]) })
    power[2] = power[3] = 1
    power[4] = flicker(cabin)
    const windows = [flicker(cabin - 0.3), flicker(cabin - 0.62), flicker(cabin - 0.46)]
    spray.begin()
    const doorOpen = door < 0 ? 0 : clamp((door - 0.06) / 1.48, 0, 1)
    home.set(time, windows, cabin - 0.55, spray, doorOpen)
    const spark = cabin < 0 ? 1 : 1 - smoothstep(cabin, 0, 0.3)
    const bright = bird.root.position
    if (spark > 0 && mode !== 'menu') {
      // Until the window is lit, its light belongs to the robin.
      uniforms.lamps.value[5].copy(bright).y -= 0.1
      power[5] = 0.34 * spark
      const pulse = spark * (0.85 + 0.15 * sin(time * 11))
      spray.put(bright.x, bright.y, bright.z, 0.62, 1, 0.56, 0.24, 0.42 * pulse, 1)
      spray.put(bright.x, bright.y, bright.z, 0.9, 1, 0.8, 0.5, 0.5 * pulse, 2)
    } else uniforms.lamps.value[5].copy(home.glow)
    particles(time, dt, smoothstep(cabin, 0, 2.5))
    // A glint on each lantern, flaring as it catches.
    const flare = (p, on, since, size) => {
      if (on <= 0) return
      const kick = since < 0 ? 0 : Math.exp(-since * 1.9)
      const toward = camera.position.clone().sub(p).setLength(0.3).add(p)
      spray.put(toward.x, toward.y, toward.z, size * (1 + 0.1 * sin(time * 2.3 + p.z) + 2.2 * kick), 1, 0.78, 0.46, on * (0.4 + 0.6 * kick), 2)
    }
    TRAIL.forEach((i, k) => flare(uniforms.lamps.value[i], power[i], lamps[k], 0.85))
    flare(uniforms.lamps.value[2], power[2], -1, 0.7)
    flare(uniforms.lamps.value[4], power[4], cabin, 0.8)
    if (door >= 0) {
      flare(home.heart, smoothstep(door, 0, 0.75) * (1 - smoothstep(door, 0.35, 1.1)), 1.4 - door, 1.2 + door * 0.4)
      flare(doorThreshold, smoothstep(door, 0.12, 1.45), 1.4 - door, 1.35 + door * 0.55)
    }
    shine.draw(spray, camera, time, girl.position, { near, strength, door })
    spray.end()
  }

  /** One frame of the walk to the door. She goes only where she is taken. */
  function arrive(dt) {
    const a = walkUp
    const time = uniforms.time.value
    a.t += dt
    let forward = key('KeyW') + key('ArrowUp') - key('KeyS') - key('ArrowDown') + (drag ? 1 : 0) - pad.y
    let side = key('KeyD') + key('ArrowRight') - key('KeyA') - key('ArrowLeft') + pad.x
    forward = clamp(forward, -1, 1)
    side = clamp(side, -1, 1)
    if (a.go < 0 && a.t > 1 && hypot(forward, side) > 0.2) {
      a.go = 0
      handlers.onStart?.()
    }
    if (a.go >= 0) a.go += dt
    a.lamps = a.lamps.map((since) => (since < 0 ? since : since + dt))
    if (a.cabin >= 0) a.cabin += dt
    if (a.door >= 0) {
      a.door += dt
      forward = 1
      side = 0
    }
    if (a.go < 0) forward = side = 0
    // Holding forward is enough: the view drifts round to follow the trail.
    a.steer += dt
    if (a.door < 0) {
      if (forward > 0 && a.go > 1.2 && a.steer > 1.4) {
        const aim = at(a.s + 2.6)
        const turn = atan2(girl.position.x - aim.x, girl.position.z - aim.z) - yaw
        yaw += atan2(sin(turn), cos(turn)) * (1 - Math.exp(-1.5 * dt))
        pitch += (-0.15 - pitch) * (1 - Math.exp(-0.6 * dt))
      }
    } else {
      const turn = atan2(girl.position.x - doorTarget.x, girl.position.z - doorTarget.z) - yaw
      yaw += atan2(sin(turn), cos(turn)) * (1 - Math.exp(-2.8 * dt))
      pitch += (-0.08 - pitch) * (1 - Math.exp(-1.8 * dt))
    }
    yaw -= pad.look * dt * 1.5
    const nearStep = a.door < 0 ? 1 : smoothstep(hypot(girl.position.x - doorTarget.x, girl.position.z - doorTarget.z), 0.18, 0.75)
    const ease = smoothstep(a.go, 0.2, 1.5) * (a.door < 0 ? 1 : (1 - smootherstep(a.door, 0.25, 1.45)) * lerp(0.35, 1, nearStep))
    uniforms.snowBoost.value = 0
    const stormStrength = lerp(1, 0.5, smoothstep(a.s, length - 10, length - 2)) * (a.door < 0 ? 1 : lerp(1, 0.35, smoothstep(a.door, 0.2, 1.8)))
    weather(dt, stormStrength)
    const fast = key('ShiftLeft') || key('ShiftRight') || pad.fast
    const wishPace = a.door < 0
      ? (fast ? ARRIVAL.hurry : ARRIVAL.pace)
      : lerp(fast ? ARRIVAL.hurry : ARRIVAL.pace, ARRIVAL.pace * 0.9, smoothstep(a.door, 0, 0.45))
    const p = girl.position
    const deep = smoothstep(depthAt(p.x, p.z), 0.07, 0.2)
    const into = smoothstep(a.go, 0, 1.6) * uniforms.storm.value * (0.35 + 0.65 * set.gust)
    const foot = actor.update(dt, yaw, pitch, side, forward, {
      pace: wishPace * ease * min(1, hypot(side, forward)) * (1 - 0.1 * into),
      hurry: fast ? 1 : 0, wade: deep, wind: into, keep: fence,
    })
    girl.visible = true
    snow.walk(actor)
    for (let d = -1; d <= 1; d += 0.1) {
      const s = clamp(a.s + d, 0, length)
      if (at(s).distanceToSquared(p) < at(a.s).distanceToSquared(p)) a.s = s
    }
    const away = hypot(p.x - doorstep.x, p.z - doorstep.z)
    if (a.door < 0 && away < ARRIVAL.door) {
      a.door = 0
      handlers.onDoor?.()
    }
    if (mode === 'arrive' && a.go > 0) {
      handlers.onWalk?.(a.s, a.go, a.door)
    }
    if (foot >= 0 && a.go >= 0) {
      const sole = uniforms.footprints.value[foot]
      const spot = v(sole.x, snowTop(sole.x, sole.z), sole.z)
      shine.step(spot)
      sparkle(spot, 5, 0.7, 1)
      // Powder thrown forward by the boot, then taken by the wind.
      for (let i = 0; i < 12; i++) {
        emit(spot, 0.9, 0.5 + 0.5 * Math.random(), 0.05 + 0.09 * Math.random(), [0.62, 0.7, 0.86], 0)
        flecks.at(-1).v.x -= sin(girl.rotation.y) * 0.6
        flecks.at(-1).v.z -= cos(girl.rotation.y) * 0.6
      }
      handlers.onStep?.(foot, fast ? 1 : 0.6)
    }

    // Robin: on her mitten, then always a little way ahead, lighting lamps.
    const held = a.go < 0 ? 1 : 1 - smoothstep(a.go, 0.1, 1)
    const hand = held > 0 ? actor.greet(held, held, 0.4 * sin(a.t * 3.3)) : null
    const q = bird.root.position
    const before = q.clone()
    let aloft = 1
    if (a.go < 0) {
      q.copy(hand)
      aloft = 0
    } else {
      const next = a.lamps.findIndex((since, k) => since < 0 && hypot(p.x - lit[k].x, p.z - lit[k].z) < ARRIVAL.lantern)
      const toLamp = next >= 0
      const toDoor = a.cabin < 0 && away < ARRIVAL.cabin
      const goal = toDoor ? litCabin : toLamp ? lit[next] : a.cabin > 0.4 ? perch : flight(a.s, time)
      const hop = goal.clone().sub(q).multiplyScalar(1 - Math.exp(-(toLamp || toDoor ? 3.2 : 2.2) * dt))
      q.add(hop.clampLength(0, 6.5 * dt))
      q.y += dt * 0.5 * (1 - smoothstep(a.go, 0.3, 0.9))
      const there = q.distanceTo(goal)
      if (toLamp && !toDoor && there < 0.3) {
        a.lamps[next] = 0
        sparkle(uniforms.lamps.value[TRAIL[next]], 46, 1.7, 1.7)
        handlers.onLight?.('lantern')
      }
      if (toDoor && there < 0.3) {
        a.cabin = 0
        a.lamps = a.lamps.map((since) => max(0, since))
        sparkle(uniforms.lamps.value[4], 60, 2, 2)
        handlers.onLight?.('cabin')
      }
      if (goal === perch) aloft = smoothstep(there, 0.02, 0.25)
    }
    const sing = (a.go < 0 && a.t % 3.4 > 2.9) || a.lamps.some((since) => since > 0.2 && since < 0.5) || (a.cabin > 2.6 && a.cabin < 3)
    bird.pose(time, aloft, sing ? max(0, sin(time * 30)) : 0)
    const way = q.clone().sub(before)
    const face = a.go < 0 ? PI + 0.5 : hypot(way.x, way.z) > 1e-3 ? atan2(-way.x, -way.z) : bird.root.rotation.y
    const delta = atan2(sin(face - bird.root.rotation.y), cos(face - bird.root.rotation.y))
    bird.root.rotation.y += delta * (dt && a.go >= 0 ? 1 - Math.exp(-9 * dt) : 1)
    bird.root.scale.setScalar(1.12)
    if (a.go > 0.2 && aloft > 0.7 && Math.random() < dt * 52) emit(q, 0.22, 1.5, 0.04 + Math.random() * 0.05, [1, 0.66, 0.34], Math.random() < 0.3 ? 2 : 1)

    // Camera: close on her face until she sets off, then round behind her.
    const u = smoothstep(a.go, 0, 2.7)
    const tall = camera.aspect < 1
    if (u < 1) {
      const behind = camera.position.clone()
      const turned = camera.quaternion.clone()
      const crown = p.clone().add(v(0, 1.33, 0))
      const bx = behind.x - crown.x
      const bz = behind.z - crown.z
      const front = heading(0) + PI + 0.2
      const back = atan2(bx, bz)
      const sweep = atan2(sin(back - front), cos(back - front))
      const angle = front + (sweep > 0 ? sweep : sweep + 2 * PI) * u
      const radius = lerp(1.5 - 0.05 * min(a.t, 4), hypot(bx, bz), u)
      eye.set(crown.x + sin(angle) * radius, crown.y + lerp(0.07, behind.y - crown.y, u) + 0.1 * sin(u * PI), crown.z + cos(angle) * radius)
      camera.position.copy(eye)
      camera.lookAt(crown)
      const join = smoothstep(u, 0.45, 1)
      camera.quaternion.slerp(turned, join)
      camera.position.lerp(behind, smoothstep(u, 0.75, 1))
      // Let the backdrop come into focus as she turns towards it.
      uniforms.focus.value = u > 0.5 ? 0 : radius + 0.16 + u * 12
    } else uniforms.focus.value = 0
    // The camera is out in it too, calming cleanly as she steps onto the porch.
    const calmDoor = a.door < 0 ? 1 : 1 - smoothstep(a.door, 0, 0.65)
    const shake = u * uniforms.storm.value * (0.3 + 0.7 * set.gust) * (calm ? 0 : 1) * calmDoor
    camera.rotateZ(shake * (0.006 * sin(time * 1.9) + 0.0022 * sin(time * 11.3)))
    camera.rotateX(shake * 0.0026 * sin(time * 8.7 + 1))
    const baseFov = lerp(tall ? 60 : 40, tall ? 72 : 54, u)
    if (a.door >= 0) {
      const glide = smootherstep(a.door, 0.04, 2.25)
      const lookBlend = smootherstep(a.door, 0.08, 1.85)
      const followPos = camera.position.clone()
      const followQuat = camera.quaternion.clone()
      const inv = 1 - glide
      camera.position.set(
        inv * inv * followPos.x + 2 * inv * glide * doorMidEye.x + glide * glide * doorFinalEye.x,
        inv * inv * followPos.y + 2 * inv * glide * doorMidEye.y + glide * glide * doorFinalEye.y,
        inv * inv * followPos.z + 2 * inv * glide * doorMidEye.z + glide * glide * doorFinalEye.z,
      )
      camera.lookAt(foyerLook)
      const doorQuat = camera.quaternion.clone()
      camera.quaternion.copy(followQuat).slerp(doorQuat, lookBlend)
      camera.fov = lerp(baseFov, tall ? 62 : 45, smootherstep(a.door, 0.05, 2.35))
    } else {
      camera.fov = baseFov
    }
    camera.position.y = max(camera.position.y, snowTop(camera.position.x, camera.position.z) + 0.16)
    camera.updateProjectionMatrix()
    // Glints face the camera, so they are drawn once it has settled.
    lights(dt, { lamps: a.lamps, cabin: a.cabin, door: a.door, near: a.s, strength: smoothstep(a.go, 0.2, 2.5) })
    // Draw most of the deep snow ahead of her, where the camera is looking.
    snow.centre(lerp(p.x, p.x - sin(yaw) * 2.6, u), lerp(p.z, p.z - cos(yaw) * 2.6, u))
  }

  function arrivalStart() {
    Object.assign(walkUp, { t: 0, go: -1, s: 0, lamps: TRAIL.map(() => -1), cabin: -1, door: -1, steer: 9 })
    const start = at(0)
    actor.place(start.x, start.z, heading(0))
    yaw = heading(0)
    pitch = -0.15
    flecks.length = 0
    snow.clear()
    shine.clear()
    bird.root.visible = true
  }

  /** The cabin behind the menu: Christmas lights glowing, heavy snowfall, and her by the door. */
  function menuPicture(dt) {
    const time = uniforms.time.value
    woken += dt
    uniforms.snowBoost.value = 1
    weather(dt, 0.54 + 0.76 * (sweep < 0 ? 0 : smoothstep(sweep, 0, GUST.rise)))
    girl.visible = true
    actor.place(seat.x, seat.z, -0.2)
    actor.stand(0, 0, 0, { wind: 0.35 * uniforms.storm.value })
    snow.walk(actor)
    const again = (time % 17) - 2
    const hello = smoothstep(again, 0, 0.45) * (1 - smoothstep(again, 2.1, 2.7))
    if (hello > 0) actor.wave(time, hello)
    actor.fill.value = 0.44
    bird.root.visible = true
    bird.root.position.copy(perch)
    bird.root.rotation.y = 0.35 * sin(time * 0.5) - 0.4
    bird.root.scale.setScalar(1.12)
    bird.pose(time, 0, time % 11 < 0.5 ? max(0, sin(time * 30)) : 0)
    const shot = menuShot(time)
    uniforms.focus.value = 0
    uniforms.follow.value = 0
    camera.position.copy(shot.e)
    camera.position.y = max(camera.position.y, snowTop(shot.e.x, shot.e.z) + 0.2)
    camera.lookAt(shot.l)
    camera.fov = shot.fov
    camera.updateProjectionMatrix()
    // Gentle drifting holiday diamond-dust sparkles catching the lantern, hearth & Christmas tree light.
    if (dt > 0 && Math.random() < dt * 36) {
      const sx = shot.l.x + (Math.random() - 0.5) * 9.5
      const sz = shot.l.z + (Math.random() - 0.5) * 8.2
      const warm = Math.random() < 0.42
      emit(
        v(sx, floor + 0.85 + Math.random() * 3.1, sz),
        0.34,
        2.4,
        0.042 + Math.random() * 0.06,
        warm ? [1, 0.84, 0.52] : [0.88, 0.95, 1],
        Math.random() < 0.38 ? 2 : 1,
      )
    }
    // The first time, the cabin wakes light by light out of the dark.
    lights(dt, { lamps: [woken - 0.3, woken - 0.7], cabin: woken - 1.2, near: length, strength: 0.88 })
    snow.centre(shot.e.x + (shot.l.x - shot.e.x) * 0.62, shot.e.z + (shot.l.z - shot.e.z) * 0.62)
  }

  // ── the player ───────────────────────────────────────────────────────────
  const keys = new Set()
  let drag = null
  let yaw = 0
  let pitch = -0.139
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  let handlers = {}
  const key = (name) => Number(keys.has(name))
  const roaming = () => mode === 'arrive'
  const pad = { x: 0, y: 0, look: 0, fast: false }
  function readPad() {
    const found = Array.from(navigator.getGamepads?.() ?? []).find((g) => g?.connected)
    const axis = (i) => (Math.abs(found?.axes[i] ?? 0) > 0.2 ? found.axes[i] : 0)
    pad.x = axis(0)
    pad.y = axis(1) - (found?.buttons[12]?.pressed ? 1 : 0)
    pad.look = axis(2)
    pad.fast = Boolean(found?.buttons[7]?.pressed || found?.buttons[10]?.pressed)
  }
  window.addEventListener('keydown', (e) => {
    if (!roaming() || e.metaKey || e.ctrlKey) return
    if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault()
    keys.add(e.code)
  })
  window.addEventListener('keyup', (e) => keys.delete(e.code))
  window.addEventListener('blur', () => {
    keys.clear()
    drag = null
  })
  window.addEventListener('pointermove', (e) => {
    pointer.tx = (e.clientX / innerWidth) * 2 - 1
    pointer.ty = (e.clientY / innerHeight) * 2 - 1
  })
  canvas.addEventListener('pointerdown', (e) => {
    if (!roaming()) return
    canvas.setPointerCapture(e.pointerId)
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY }
  })
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== drag?.id) return
    yaw -= (e.clientX - drag.x) * 0.004
    pitch = clamp(pitch - (e.clientY - drag.y) * 0.004, -0.5, 0.3)
    if (hypot(e.clientX - drag.x, e.clientY - drag.y) > 0.5) walkUp.steer = 0
    drag.x = e.clientX
    drag.y = e.clientY
  })
  canvas.addEventListener('lostpointercapture', () => { drag = null })

  // ── loop ─────────────────────────────────────────────────────────────────
  let quality = 1
  let slow = 0
  function resize() {
    const w = innerWidth
    const h = innerHeight
    if (!w || !h) return
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    renderer.setPixelRatio(quality * min(devicePixelRatio, 1.5, Math.sqrt(2250000 / (w * h))))
    renderer.setSize(w, h)
  }
  window.addEventListener('resize', resize)
  resize()

  function step(elapsed) {
    const dt = min(elapsed, 0.09)
    uniforms.time.value += dt
    const ease = 1 - Math.exp(-2.2 * dt)
    pointer.x += (pointer.tx - pointer.x) * ease
    pointer.y += (pointer.ty - pointer.y) * ease
    if (sweep >= 0) sweep += dt
    uniforms.white.value = sweep < 0 ? 0
      : mode === 'arrive' ? 1 - smoothstep(sweep, 0.1, GUST.clear)
        : smoothstep(sweep, 0.05, GUST.rise)
    if (mode === 'arrive') {
      readPad()
      arrive(dt)
      handlers.onFrame?.(walkUp.t, walkUp.go)
    } else menuPicture(dt)
    world.update(camera)
    draw(scene)
  }
  let raf = 0
  let last = 0
  function tick(now) {
    raf = requestAnimationFrame(tick)
    if (document.hidden) {
      last = now
      return
    }
    const elapsed = max(0, (now - last) / 1000)
    // The menu is a slow, quiet picture: half rate keeps the laptop cool.
    if (mode === 'menu' && sweep < 0 && elapsed < 1 / 60) return
    if (mode !== 'menu' && quality > 0.6 && elapsed < 0.6) {
      slow = elapsed > 0.041 ? slow + 1 : max(0, slow - 2)
      if (slow > 34) {
        quality *= 0.8
        slow = 0
        resize()
      }
    }
    last = now
    step(elapsed)
  }
  function run(next) {
    actor.root.visible = false
    keys.clear()
    drag = null
    mode = next
    cancelAnimationFrame(raf)
    canvas.style.display = next === 'idle' ? 'none' : 'block'
    if (next === 'idle') return
    resize()
    last = performance.now()
    raf = requestAnimationFrame(tick)
  }

  // Draw each kind of shot once while the screen is still black, so neither the
  // menu nor the walk hitches on its first frames. Nothing here may be seen.
  canvas.style.display = 'none'
  const rehearse = () => {
    world.update(camera)
    draw(scene)
  }
  menuPicture(0)
  rehearse()
  arrivalStart()
  arrive(0)
  rehearse()
  Object.assign(walkUp, { go: 5, lamps: [1, 1], cabin: 1, door: 1 })
  arrive(0)
  uniforms.white.value = 0.5
  rehearse()
  uniforms.white.value = 0

  return {
    canvas,
    /** Blows the menu away. Resolves once there is nothing to see but snow. */
    gust() {
      if (mode !== 'menu') return Promise.resolve()
      sweep = 0
      return new Promise((done) => setTimeout(done, GUST.rise * 1000 + 60))
    },
    /** Hands her to the player at the far end of the trail. */
    arrive(next = {}) {
      run('arrive')
      handlers = next
      // Out of the white if a gust brought her here.
      uniforms.white.value = 1
      sweep = 0
      arrivalStart()
      home.alone(true)
      actor.fill.value = 0.3
    },
    /**
     * Returns true when the picture had to cut, false if it was there already.
     * `wake` lights the cabin up light by light.
     */
    menu({ wake = false } = {}) {
      handlers = {}
      if (mode === 'menu') return false
      flecks.length = 0
      shine.clear()
      snow.clear()
      tread()
      sweep = -1
      woken = wake ? 0 : 99
      home.alone(false)
      run('menu')
      return true
    },
    idle: () => run('idle'),
  }
}
