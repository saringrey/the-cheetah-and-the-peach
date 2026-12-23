import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { CameraFraming, SceneKit, useObjective, useSceneIntro } from '../SceneKit'
import { CabinRoom } from './room'
import { createToast, type ToastStep } from './toast'
import { BOOKSHELF, CHAIR, COFFEE_TABLE, DOOR, FIRE, ISLAND, ROOM, STAND_Z, TREE, WINDOW } from './layout'
import { PeachObject, useColliders } from '../../systems/environment/props'
import { PALETTES } from '../../systems/environment/palettes'
import { Interactable } from '../../game/interactions/interactions'
import { director, type CameraKeyframe } from '../../game/camera/director'
import { frameInput, takeInteractPress } from '../../game/input/frame'
import { exitPointerLock } from '../../game/input/input'
import { runtime } from '../../store/runtime'
import { useGame } from '../../store/gameStore'
import { audio } from '../../systems/audio/audio'
import { STORM_INSIDE, STORM_SOUND } from '../../app/CabinStage'
import { CABIN_LINES, CHAPTER_TITLES } from '../../content/gameContent'
import { getDialogue } from '../../content/dialogue'
import { clamp01, damp, smootherstep } from '../../utils/math'
import { geo, storybook } from '../../utils/assets'
import type { Figure } from '../../hollow/girl'
import type { InteractionVerb } from '../../types'

const FLOOR = 0.04
const floor = () => FLOOR
/** Named, so nothing else can hand her back mid-slice. */
const HOLD = 'toast'
const OUT = 0.65
const FORWARD = { x: Math.sin(CHAIR.facing), z: Math.cos(CHAIR.facing) }
const HANDS_VIEW_STEPS = new Set<ToastStep>(['slice', 'load', 'toasting', 'take', 'butter', 'sugar'])
const HUD_STEPS = new Set<ToastStep>(['slice', 'butter', 'sugar'])
const HUD_HINTS: Record<'slice' | 'butter' | 'sugar', string> = {
  slice: 'Slide mouse/trackpad back & forth across the loaf to cut 2 slices',
  butter: 'Move mouse/trackpad across both left & right slices to spread butter',
  sugar: 'Shake mouse/trackpad over both slices to sprinkle cinnamon sugar',
}

const shot = (pos: CameraKeyframe['pos'], look: CameraKeyframe['look'], fov: number, duration = 1): CameraKeyframe => ({ pos, look, fov, duration })

const PROMPT: Partial<Record<ToastStep, [InteractionVerb, string?]>> = {
  slice: ['slice', 'the bread'],
  load: ['toast', 'both slices'],
  take: ['collect', 'the toast'],
  butter: ['butter', 'butter'],
  sugar: ['sprinkle', 'cinnamon sugar'],
  lift: ['collect', 'the plate'],
  eat: ['eat'],
}

type Mode = 'arriving' | 'free' | 'walking' | 'cooking' | 'carrying' | 'sitting' | 'over'

function emitHandsHud(step: 'slice' | 'butter' | 'sugar' | null, left = 0, right = 0) {
  if (typeof window === 'undefined') return
  window.dispatchEvent(
    new CustomEvent('cheetah:hands-hud', {
      detail: step
        ? { step, hint: HUD_HINTS[step], left: clamp01(left), right: clamp01(right) }
        : { step: null },
    }),
  )
}

/**
 * The first level, part two: in from the storm, and cinnamon toast for one.
 * She explores the candle-lit cabin, slices/toasts/butters/sugars in first-person
 * hands view, eats by the fire, and fades straight to Ty Warner Park.
 */
export function CabinScene() {
  const { scene } = useThree()
  const [mode, setMode] = useState<Mode>('arriving')
  const [bookPickedUp, setBookPickedUp] = useState(false)
  const bookPickedUpRef = useRef(false)
  bookPickedUpRef.current = bookPickedUp

  const door = useRef(1)
  const doorGoal = useRef(1)
  const doorCloseT = useRef(0)
  const doorCreaked = useRef(false)
  const doorLatched = useRef(false)

  const standing = useRef(ISLAND.x)
  const seated = useRef(0)
  const shown = useRef(0)
  const timers = useRef<number[]>([])
  const crackleWait = useRef(1.1)
  const girlRef = useRef<THREE.Object3D | null>(null)
  const heldBookRef = useRef<THREE.Group>(null)
  const clickPressRef = useRef(false)
  const lastHudRef = useRef('')

  const later = useCallback((run: () => void, ms: number) => {
    timers.current.push(window.setTimeout(run, ms))
  }, [])
  const say = useCallback((text: string, ms = 4200) => {
    useGame.getState().setNarration(text)
    later(() => {
      if (useGame.getState().narration === text) useGame.getState().setNarration(null)
    }, ms)
  }, [later])

  const toast = useMemo(
    () =>
      createToast({
        onStep: (step) => onStep.current(step),
        onCue: (cue) => audio.cue(cue),
        onHold: (amount) => { shown.current = amount },
      }),
    [],
  )

  const SHOTS = useMemo(() => {
    const a = toast.anchors
    const midX = (a.toaster.x + a.board.x) * 0.5
    return {
      counter: shot([a.plate.x - 0.12, 1.54, 0.58], [a.board.x, 0.98, -0.88], 39, 1.15),
      board: shot([a.board.x, 1.48, -1.24], [a.board.x, a.top + 0.04, a.board.z + 0.02], 38, 0.85),
      toaster: shot([midX, 1.48, -1.32], [midX, a.top + 0.08, a.board.z + 0.01], 43, 0.85),
      plate: shot([a.plate.x, 1.48, -1.16], [a.plate.x, a.top + 0.02, a.plate.z - 0.01], 37, 0.85),
      lift: shot([a.plate.x - 0.05, 1.54, 0.65], [a.plate.x - 0.1, 1.0, -0.95], 38, 1.05),
      chair: shot([-2.05, 1.32, -0.15], [CHAIR.x, 0.86, CHAIR.z], 38, 1.5),
      room: shot([0.9, 1.75, -0.4], [-3.2, 0.9, FIRE.z + 0.1], 46, 5),
    }
  }, [toast])

  const onStep = useRef<(step: ToastStep) => void>(() => {})
  onStep.current = (step) => {
    if (step === 'slice') director.hold(SHOTS.board)
    if (step === 'load') director.hold(SHOTS.toaster)
    if (step === 'toasting') say(CABIN_LINES.toasting, 3200)
    if (step === 'take') say(CABIN_LINES.ready, 2600)
    if (step === 'butter') director.hold(SHOTS.plate)
    if (step === 'sugar') director.hold(SHOTS.plate)
    if (step === 'lift') {
      toast.setHandsView(false)
      if (girlRef.current) girlRef.current.visible = true
      emitHandsHud(null)
      lastHudRef.current = ''
      director.hold(SHOTS.lift)
    }
    if (step === 'carry') {
      toast.setHandsView(false)
      if (girlRef.current) girlRef.current.visible = true
      emitHandsHud(null)
      lastHudRef.current = ''
      say(CABIN_LINES.carry)
      const side = runtime.playerPos.x
      const endLeft = ISLAND.x - ISLAND.w / 2 - 0.45
      runtime.puppet = {
        path: [[Math.min(side, endLeft + 0.45), STAND_Z], [endLeft, STAND_Z], [endLeft, 0.15]],
        facing: 0,
        pace: 1.15,
        arrived: false,
      }
      runtime.camYaw = 1.95
      director.hold(null)
      setMode('carrying')
    }
    if (step === 'eat' && toast.count === 1) say(CABIN_LINES.first, 5200)
    if (step === 'done') {
      say(CABIN_LINES.last, 6500)
      director.hold(SHOTS.room)
      setMode('over')
      later(() => useGame.getState().transitionToChapter('town', undefined, { mode: 'dissolve' }), 5200)
    }
  }

  // Book-holding IK pose: mittens grip the outer hardcover edges cleanly without clipping.
  const bookSpot = useMemo(() => new THREE.Vector3(), [])
  const bookLeft = useMemo(() => new THREE.Vector3(), [])
  const bookRight = useMemo(() => new THREE.Vector3(), [])
  const bookPose = useCallback((figure: Figure, dt: number, time: number) => {
    const bob = 0.008 * Math.sin(time * 2.1)
    const centerLocal = bookSpot.set(0, 0.96 + bob, -0.28)
    if (heldBookRef.current) {
      figure.root.localToWorld(bookLeft.copy(centerLocal))
      heldBookRef.current.position.copy(bookLeft)
      heldBookRef.current.rotation.set(-0.42, runtime.playerFacing + Math.PI, 0, 'YXZ')
      heldBookRef.current.visible = true
    }
    // Book width is 0.17m (half 0.085m); pad outward 0.026m so mittens grip outer cover edges cleanly.
    bookLeft.set(centerLocal.x + 0.111, centerLocal.y, centerLocal.z)
    bookRight.set(centerLocal.x - 0.111, centerLocal.y, centerLocal.z)
    figure.reach(0, bookLeft, 1)
    figure.reach(1, bookRight, 1)
    figure.head.rotation.x -= 0.18 * (1 - Math.exp(-8 * dt))
  }, [bookLeft, bookRight, bookSpot])

  // ── in from the cold ────────────────────────────────────────────────────
  useEffect(() => {
    const s = useGame.getState()
    s.setCheckpoint([DOOR.x, FLOOR, 2.25], Math.PI)
    s.persist()
    runtime.playerPos.set(DOOR.x, FLOOR, ROOM.z + 0.78)
    runtime.playerFacing = Math.PI
    runtime.camYaw = 0.36
    runtime.holdControl(HOLD, true)
    runtime.puppet = { path: [], facing: Math.PI, pace: 1, arrived: false }
    // Early world cue ~4.5s after cabin start.
    later(() => useGame.getState().showWhisper('still... always right behind you <3', 'love'), 4500)
    const pending = timers.current
    return () => {
      pending.forEach((id) => window.clearTimeout(id))
      pending.length = 0
      audio.stopOptional(STORM_SOUND, 'sfx', 0.8)
      audio.stopOptional(STORM_INSIDE, 'sfx', 2)
      director.hold(null)
      toast.setHandsView(false)
      emitHandsHud(null)
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('cheetah:inspect-photo', { detail: { src: null } }))
      }
      if (girlRef.current) girlRef.current.visible = true
      toast.dispose()
    }
  }, [later, toast])

  useSceneIntro(() => {
    runtime.puppet = { path: [[DOOR.x, 2.25]], facing: Math.PI - 0.35, pace: 1.05, arrived: false }
    audio.stopOptional(STORM_SOUND, 'sfx', 1.8)
    later(() => {
      doorGoal.current = 0
      audio.stopOptional(STORM_SOUND, 'sfx', 1.2)
      void audio.playOptional(STORM_INSIDE, 'sfx', { loop: true })
    }, 1550)
    void director
      .play(
        [
          { pos: [0.65, 1.52, 0.72], look: [DOOR.x, 1.14, ROOM.z - 0.05], duration: 0, fov: 44, ease: 'smooth' },
          { pos: [0.85, 1.48, 1.35], look: [DOOR.x - 0.15, 1.1, 2.35], duration: 2.2, fov: 42, ease: 'smooth' },
          { pos: [2.05, 1.58, 3.35], look: [0.85, 1.06, 1.35], duration: 2.4, fov: 41, ease: 'smoother' },
        ],
        { skipAfter: 1.2, returnTime: 1.5 },
      )
      .then((result) => {
        if (result === 'cancelled') return
        runtime.puppet = null
        runtime.holdControl(HOLD, false)
        setMode('free')
        const card = CHAPTER_TITLES.cabin
        useGame.getState().showChapterCard(card.title, card.subtitle)
        later(() => say(CABIN_LINES.home), 2400)
        later(() => say(CABIN_LINES.hungry), 7600)
      })
  }, 0.45)

  // ── First-person Hands View pointer tracking ────────────────────────────
  useEffect(() => {
    if (mode !== 'cooking' || typeof window === 'undefined') return
    exitPointerLock()
    let prevX: number | null = null
    let prevY: number | null = null
    let down = false

    const toNorm = (e: PointerEvent) => ({
      nx: (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1,
      ny: (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1,
    })

    const onMove = (e: PointerEvent) => {
      const s = useGame.getState()
      if (s.phase !== 'playing' || s.dialogue) return
      const { nx, ny } = toNorm(e)
      const moved = prevX === null || prevY === null ? 0 : Math.hypot(nx - prevX, ny - prevY)
      prevX = nx
      prevY = ny
      toast.drivePointer(nx, ny, down, moved)
    }

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return
      const s = useGame.getState()
      if (s.phase !== 'playing' || s.dialogue) return
      down = true
      const { nx, ny } = toNorm(e)
      prevX = nx
      prevY = ny
      toast.drivePointer(nx, ny, true, 0.04)
      clickPressRef.current = true
    }

    const onUp = (e: PointerEvent) => {
      down = false
      const { nx, ny } = toNorm(e)
      toast.drivePointer(nx, ny, false, 0)
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('pointerup', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointerup', onUp)
    }
  }, [mode, toast])

  // ── to the counter ──────────────────────────────────────────────────────
  const cook = () => {
    audio.cue('ui')
    useGame.getState().setNarration(null)
    if (bookPickedUpRef.current) {
      setBookPickedUp(false)
      if (heldBookRef.current) heldBookRef.current.visible = false
    }
    runtime.holdControl(HOLD, true)
    const { x, z } = runtime.playerPos
    const end = x < ISLAND.x ? ISLAND.x - ISLAND.w / 2 - 0.45 : ISLAND.x + ISLAND.w / 2 + 0.45
    const path: [number, number][] = z < -1.05 ? [] : [[end, Math.min(z, -0.1)], [end, STAND_Z + 0.06]]
    runtime.puppet = { path: [...path, [ISLAND.x, STAND_Z]], facing: 0, pace: 1.25, arrived: false }
    runtime.posing = null
    director.hold(SHOTS.counter)
    setMode('walking')
  }

  const sit = () => {
    audio.cue('ui')
    runtime.holdControl(HOLD, true)
    runtime.puppet = {
      path: [[CHAIR.x + FORWARD.x * OUT, CHAIR.z + FORWARD.z * OUT]],
      facing: CHAIR.facing,
      pace: 1,
      arrived: false,
    }
    director.hold(SHOTS.chair)
    setMode('sitting')
  }

  const toggleBook = () => {
    audio.cue('bookPickup')
    if (!bookPickedUpRef.current) {
      setBookPickedUp(true)
      runtime.posing = bookPose
      useGame.getState().startDialogue(getDialogue('cabin.bookPickup'))
    } else {
      setBookPickedUp(false)
      runtime.posing = null
      if (heldBookRef.current) heldBookRef.current.visible = false
    }
  }

  const inspectDrawing = () => {
    audio.cue('ui')
    useGame.getState().startDialogue(getDialogue('cabin.tableDrawing'))
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('cheetah:inspect-photo', {
          detail: {
            src: '/memories/table-drawing.png',
            caption: '"Maybe tomorrow will be kinder to me"',
          },
        }),
      )
    }
  }

  useFrame(({ clock }, raw) => {
    const s = useGame.getState()
    if (s.phase !== 'playing') return
    const dt = Math.min(raw, 0.05)

    if (!girlRef.current) {
      girlRef.current = scene.getObjectByName('girl') ?? null
    }

    // Smooth ~1.45s door close animation with creak on start and latch click on shut.
    if (doorGoal.current) {
      door.current = damp(door.current, 1, 5, dt)
    } else if (!doorLatched.current) {
      if (!doorCreaked.current) {
        doorCreaked.current = true
        audio.cue('doorCreak')
      }
      doorCloseT.current = Math.min(1, doorCloseT.current + dt / 1.45)
      door.current = 1 - smootherstep(doorCloseT.current)
      if (doorCloseT.current >= 1) {
        door.current = 0
        doorLatched.current = true
        audio.cue('doorClose')
      }
    }

    // Organic hearth wood-fire crackle pops
    crackleWait.current -= dt
    if (crackleWait.current <= 0) {
      crackleWait.current = 0.85 + Math.random() * 2.25
      audio.cue('fireCrackle')
    }

    if (mode === 'free') {
      runtime.posing = bookPickedUpRef.current ? bookPose : null
      if (heldBookRef.current && !bookPickedUpRef.current) heldBookRef.current.visible = false
    }

    if (mode === 'arriving' || mode === 'free') {
      if (girlRef.current && !girlRef.current.visible) girlRef.current.visible = true
      return
    }

    const puppet = runtime.puppet
    if (mode === 'carrying') {
      if (girlRef.current) girlRef.current.visible = true
      runtime.posing ??= toast.pose
      if (puppet?.arrived) {
        runtime.puppet = null
        runtime.holdControl(HOLD, false)
      }
      toast.update(dt, clock.elapsedTime, false, false)
      return
    }

    runtime.holdControl(HOLD, true)

    if (mode === 'walking') {
      if (!puppet) runtime.puppet = { path: [[ISLAND.x, STAND_Z]], facing: 0, pace: 1.25, arrived: false }
      else if (puppet.arrived) {
        standing.current = ISLAND.x
        runtime.posing = toast.pose
        toast.setHandsView(true)
        director.hold(SHOTS.board)
        setMode('cooking')
      }
      return
    }

    if (mode === 'sitting' || mode === 'over') {
      if (girlRef.current) girlRef.current.visible = true
      runtime.posing ??= toast.pose
      const before = puppet?.slide
      if (!puppet || (puppet.arrived && !before)) {
        runtime.puppet = { path: [[CHAIR.x + FORWARD.x * 0.02, CHAIR.z + FORWARD.z * 0.02]], facing: CHAIR.facing, pace: 0.62, slide: true, arrived: false }
      } else if (before && seated.current < 1) {
        seated.current = clamp01(seated.current + dt / 1.15)
        toast.sitting = seated.current
        if (seated.current === 1) toast.eat()
      }
    }

    const clickPress = clickPressRef.current && toast.step !== 'slice'
    clickPressRef.current = false
    const press = takeInteractPress() || frameInput.jumpPressed || clickPress
    const stand = toast.update(dt, clock.elapsedTime, press, frameInput.interactHeld)

    const inHandsView = mode === 'cooking' && HANDS_VIEW_STEPS.has(toast.step)
    toast.setHandsView(inHandsView)
    if (girlRef.current) {
      girlRef.current.visible = !inHandsView || director.blend < 0.25
    }

    if (mode === 'cooking' && toast.step !== 'carry') {
      runtime.posing ??= toast.pose
      standing.current = damp(standing.current, stand, 6.5, dt)
      runtime.puppet = { path: [], facing: 0, pace: 0, slide: true, arrived: true }
      runtime.playerPos.x = standing.current
      runtime.playerPos.z = STAND_Z
    }

    if (inHandsView && HUD_STEPS.has(toast.step)) {
      const hudStep = toast.step as 'slice' | 'butter' | 'sugar'
      const { left, right } = toast.getSliceProgress()
      const key = `${hudStep}:${Math.round(left * 100)}:${Math.round(right * 100)}`
      if (key !== lastHudRef.current) {
        lastHudRef.current = key
        emitHandsHud(hudStep, left, right)
      }
    } else if (lastHudRef.current !== '') {
      lastHudRef.current = ''
      emitHandsHud(null)
    }

    const prompt = toast.busy || s.interstitial || mode === 'over' ? undefined : PROMPT[toast.step]
    s.setPrompt(prompt ? { verb: prompt[0], label: prompt[1], hold: shown.current } : null)
  })

  useColliders(
    () => [
      { kind: 'box', x: ISLAND.x, z: ISLAND.z, hw: ISLAND.w / 2 + 0.04, hd: ISLAND.d / 2 + 0.04, rot: 0, noCam: true },
      { kind: 'box', x: 0.45, z: -ROOM.z + 0.34, hw: 2.32, hd: 0.35, rot: 0, noCam: true },
      { kind: 'box', x: 3.32, z: -ROOM.z + 0.38, hw: 0.48, hd: 0.38, rot: 0, noCam: true },
      { kind: 'box', x: -ROOM.x + 0.56, z: FIRE.z, hw: 0.56, hd: 1.05, rot: 0, noCam: true },
      { kind: 'box', x: -ROOM.x + 0.32, z: FIRE.z - 1.48, hw: 0.32, hd: 0.4, rot: 0, noCam: true },
      { kind: 'circle', x: TREE.x, z: TREE.z, r: 0.72, noCam: true },
      { kind: 'box', x: COFFEE_TABLE.x, z: COFFEE_TABLE.z, hw: 0.48, hd: 0.3, rot: COFFEE_TABLE.rot, noCam: true },
      { kind: 'circle', x: -0.22, z: 2.42, r: 0.28, noCam: true },
      { kind: 'circle', x: CHAIR.x, z: CHAIR.z, r: 0.46, noCam: true },
      { kind: 'box', x: BOOKSHELF.x, z: BOOKSHELF.z, hw: 0.24, hd: 0.78, rot: 0, noCam: true },
      { kind: 'circle', x: -0.45, z: -0.02, r: 0.24, noCam: true },
      { kind: 'circle', x: 0.65, z: -0.02, r: 0.24, noCam: true },
    ],
    [],
  )

  const talk = (id: string) => () => {
    useGame.getState().startDialogue(getDialogue(id))
    audio.cue('ui')
  }
  const free = () => mode === 'free'
  const carrying = () => mode === 'carrying'

  const bookMats = useMemo(
    () => ({
      cover: storybook({ color: '#8a2f32', roughness: 0.72, rim: 0.22 }),
      pages: storybook({ color: '#efe3ca', roughness: 0.9, rim: 0.08 }),
      gold: storybook({ color: '#d7a44a', roughness: 0.35, metalness: 0.5, rim: 0.25 }),
    }),
    [],
  )

  return (
    <SceneKit
      chapter="cabin"
      palette={PALETTES.cabin}
      height={floor}
      bounds={{ minX: -ROOM.x + 0.42, maxX: ROOM.x - 0.42, minZ: -ROOM.z + 0.42, maxZ: ROOM.z - 0.45 }}
      spawn={{ position: [DOOR.x, FLOOR, 2.25], facing: Math.PI }}
      ambience="cabin"
      music="cottage"
      surface="wood"
      wind={0}
      mist={0}
      volumetricLight={0}
      guideAfter={0}
      shadowRadius={6.2}
      fogGround={0}
      fadeIn={2.2}
    >
      <CameraFraming distance={3.15} lookHeight={1.04} />
      <ObjectiveFor mode={mode} />
      <CabinRoom open={door} bookPickedUp={bookPickedUp} />
      <primitive object={toast.root} />

      {/* Book held neatly between Maggi's mittens when picked up from the bookshelf */}
      <group ref={heldBookRef} visible={false}>
        <mesh geometry={geo.box()} material={bookMats.cover} scale={[0.17, 0.23, 0.036]} castShadow />
        <mesh geometry={geo.box()} material={bookMats.pages} position={[0.002, 0, -0.002]} scale={[0.158, 0.218, 0.028]} />
        <mesh geometry={geo.box()} material={bookMats.gold} position={[-0.085, 0.04, 0]} scale={[0.006, 0.016, 0.032]} />
      </group>

      {/* Peach keepsake resting on top of the timber mantel */}
      <PeachObject position={[-ROOM.x + 0.34, 1.54, FIRE.z - 0.22]} scale={0.5} />

      <Interactable id="cabin-kitchen" verb="make" label="cinnamon toast" position={[ISLAND.x, 0.9, ISLAND.z]} radius={1.6} priority={-0.5} enabled={free} onInteract={cook} />
      <Interactable id="cabin-chair" verb="sit" label="by the fire" position={[CHAIR.x, 0.5, CHAIR.z]} radius={1.55} enabled={carrying} onInteract={sit} />
      <Interactable id="cabin-fire" verb="inspect" label="the fire" position={[-ROOM.x + 0.95, 0.7, FIRE.z]} radius={1.65} enabled={free} onInteract={talk('cabin.fire')} />
      <Interactable id="cabin-stockings" verb="inspect" label="the stockings" position={[-ROOM.x + 0.72, 1.28, FIRE.z + 0.72]} radius={1.55} priority={-0.1} enabled={free} onInteract={talk('cabin.stockings')} />
      <Interactable id="cabin-decor" verb="inspect" label="the reindeer & moose" position={[-ROOM.x + 0.72, 1.45, FIRE.z - 0.68]} radius={1.55} priority={-0.08} enabled={free} onInteract={talk('cabin.decor')} />
      <Interactable id="cabin-tree" verb="inspect" label="the tree" position={[TREE.x + 0.5, 1.0, TREE.z + 0.5]} radius={1.65} enabled={free} onInteract={talk('cabin.tree')} />
      <Interactable id="cabin-table-drawing" verb="inspect" label="the drawing" position={[COFFEE_TABLE.x, 0.48, COFFEE_TABLE.z]} radius={1.5} priority={-0.15} enabled={free} onInteract={inspectDrawing} />
      <Interactable
        id="cabin-book-pickup"
        verb="collect"
        label={bookPickedUp ? 'set down the book' : 'pick up a book'}
        position={[BOOKSHELF.x - 0.22, 1.12, BOOKSHELF.z]}
        radius={1.55}
        priority={-0.25}
        enabled={free}
        onInteract={toggleBook}
      />
      <Interactable id="cabin-books" verb="inspect" label="the bookshelf" position={[BOOKSHELF.x - 0.22, 1.0, BOOKSHELF.z + 0.55]} radius={1.4} priority={0.2} enabled={free} onInteract={talk('cabin.books')} />
      <Interactable id="cabin-window" verb="inspect" label="the window" position={[WINDOW.x, 1.5, -ROOM.z + 0.7]} radius={1.65} enabled={free} onInteract={talk('cabin.window')} />
      <Interactable id="cabin-door" verb="inspect" label="the door" position={[DOOR.x, 1.0, ROOM.z - 0.35]} radius={1.5} enabled={free} onInteract={talk('cabin.door')} />
    </SceneKit>
  )
}

/** A child, because SceneKit clears the objective as it mounts. */
function ObjectiveFor({ mode }: { mode: Mode }) {
  useObjective(
    mode === 'free' ? [ISLAND.x, 0.9, ISLAND.z] : mode === 'carrying' ? [CHAIR.x, 0.5, CHAIR.z] : null,
    mode === 'free' ? 'the bread' : 'the chair by the fire',
  )
  return null
}
