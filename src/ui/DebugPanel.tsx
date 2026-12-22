import { useCallback, useEffect, useRef, useState } from 'react'
import { useGame } from '../store/gameStore'
import { runtime } from '../store/runtime'
import { director } from '../game/camera/director'
import { recoverPlayerMovement } from '../game/character/movementRecovery'
import { audio } from '../systems/audio/audio'
import { CHAPTER_TITLES } from '../content/gameContent'
import { MEMORIES } from '../content/memories'
import { CONSTELLATIONS } from '../content/constellations'
import type { ChapterId, QualityPreset } from '../types'

const ENABLED = import.meta.env.VITE_ENABLE_DEBUG_TOOLS === 'true'
const PLAYABLE_CHAPTERS: ChapterId[] = [
  'cabin',
  'town',
  'stormRoad',
  'signalDecay',
  'afterRain',
  'parkingLot',
]
const LEGACY_CHAPTERS: ChapterId[] = [
  'cottage',
  'forest',
  'crossing',
  'mountain',
  'transition',
]
const SPEED_PRESETS = [0.5, 1, 2, 3.5, 6] as const
const NUDGE_STEPS = [5, 15] as const
const CAM_PRESETS: Array<{ label: string; value: number | null }> = [
  { label: 'Auto', value: null },
  { label: '3m', value: 3 },
  { label: '6m', value: 6 },
  { label: '10m', value: 10 },
  { label: '16m', value: 16 },
]

type TabId = 'teleport' | 'player' | 'story' | 'system'

interface Landmark {
  label: string
  x: number
  z: number
  facing?: number
}

const CHAPTER_LABELS: Partial<Record<ChapterId, string>> = {
  cabin: '1 · The Cabin',
  town: '2 · Alder Park',
  stormRoad: '★ 3 · Play as Rowan (Harbor Park)',
  signalDecay: '★ 3.5 · Signal Decay (physics)',
  afterRain: '★ 4 · The Quiet Hours',
  parkingLot: '★ PEARL Final Level (2030)',
  cottage: 'Archive · The Morning',
  forest: 'Archive · Memory Forest',
  crossing: 'Archive · Quiet Water',
  mountain: 'Archive · Long Climb',
  transition: 'Archive · Way Down',
}

const CHAPTER_LANDMARKS: Partial<Record<ChapterId, Landmark[]>> = {
  cabin: [
    { label: 'Kitchen Counter', x: 0.1, z: -1.18, facing: 0 },
    { label: 'Fireside Chair', x: -1.63, z: 1.63, facing: -2.35 },
    { label: 'Coffee Table', x: -1.65, z: 0.95, facing: -2.1 },
    { label: 'Bookshelf', x: 3.75, z: -0.2, facing: Math.PI / 2 },
    { label: 'Christmas Tree', x: -2.7, z: -2.1, facing: -2.4 },
    { label: 'Front Door', x: 1.85, z: 2.25, facing: Math.PI },
  ],
  cottage: [
    { label: 'Bedroom Desk', x: 1.4, z: -1.6, facing: 0.4 },
    { label: 'Front Porch', x: 0.15, z: 5.2, facing: 0 },
    { label: 'Creek Bridge', x: 24.4, z: 11.4, facing: Math.PI / 2 },
    { label: 'East Woods Trail', x: 47.5, z: 7.0, facing: Math.PI / 2 },
  ],
  town: [
    { label: 'West Gate Arch', x: -110.0, z: 12.5, facing: Math.PI / 2 },
    { label: 'Volleyball Courts', x: -84.0, z: 2.2, facing: Math.PI },
    { label: 'Long Pavilion', x: -86.0, z: 22.5, facing: 0 },
    { label: 'Spray Park', x: -30.0, z: 3.0, facing: Math.PI },
    { label: 'Clock Tower', x: -17.4, z: -22.5, facing: 2.26 },
    { label: 'Swings', x: -30.5, z: -31.2, facing: Math.PI },
    { label: 'Blue Gazebo', x: 41.8, z: -40.5, facing: Math.PI },
    { label: 'SW Pond Shore', x: -51.0, z: 53.25, facing: Math.atan2(-39.0, -139.25) },
    { label: 'Hill Halfway', x: -73.1, z: -82.3, facing: -0.8 },
    { label: 'Big Hill Summit Bench', x: -88.2, z: -84.2, facing: -2.35 },
  ],
  stormRoad: [
    { label: 'Harbor Park Spawn', x: 0, z: 88, facing: Math.PI },
    { label: 'West Cul-de-Sac', x: -48.0, z: 74.8, facing: 0 },
    { label: 'Wet Lunch Bench', x: -34.6, z: 40.2, facing: 2.75 },
    { label: 'Bus Shelter Phone', x: 18.5, z: 22.8, facing: Math.PI },
    { label: 'Alley Map', x: 32.5, z: -32.4, facing: 0 },
    { label: 'Wayside Cross', x: 13.0, z: -32.4, facing: 0 },
    { label: 'Creek Footbridge', x: 0.8, z: -3.0, facing: Math.PI },
    { label: 'Rainy Overlook', x: 0, z: -96, facing: Math.PI },
  ],
  signalDecay: [
    { label: 'Spawn Buffer', x: 0, z: 44, facing: Math.PI },
    { label: 'Zero-G Vortex', x: -22, z: 16 },
    { label: 'Compile Pad Court', x: 22, z: 10 },
    { label: 'Suspension Bridge', x: 0, z: -8 },
    { label: 'Core Archive', x: 0, z: -34 },
    { label: 'Quiet Hours Portal', x: 0, z: -43 },
  ],
  afterRain: [
    { label: 'Spawn Commuter Bench', x: 18, z: 42, facing: -2.45 },
    { label: 'Coffee Cups Bench', x: 14.5, z: 36.5 },
    { label: 'Radio Stone Wall', x: 27.5, z: 10 },
    { label: 'Willow Swings', x: 20, z: -24 },
    { label: 'Frosted Conservatory', x: -22, z: -20 },
    { label: 'Lantern Footbridge', x: -13.5, z: -8 },
    { label: 'Dawn Pier', x: 0, z: -8 },
  ],
  forest: [
    { label: 'West Entry', x: -44.0, z: 0, facing: Math.PI / 2 },
    { label: 'Clearing Bench', x: 0.5, z: 8.8, facing: 0 },
    { label: 'Elder Tree', x: 6.0, z: -5.5, facing: 0 },
    { label: 'East Exit Path', x: 47.0, z: 2.0, facing: Math.PI / 2 },
  ],
  crossing: [
    { label: 'West Dock', x: -26.5, z: 2.0, facing: Math.PI / 2 },
    { label: 'River Stone', x: -28.0, z: 10.5, facing: 0 },
    { label: 'East Dock', x: 43.0, z: -1.0, facing: Math.PI / 2 },
  ],
  mountain: [
    { label: 'Trail Base', x: 0, z: 44.0, facing: Math.PI },
    { label: 'Overlook 1', x: -16.0, z: 22.0, facing: Math.PI },
    { label: 'Overlook 2', x: 10.0, z: -10.0, facing: Math.PI },
    { label: 'Star Terrace', x: 4.0, z: -36.0, facing: Math.PI },
    { label: 'Descent Gate', x: 22.0, z: -44.0, facing: Math.PI / 2 },
  ],
  transition: [
    { label: 'Ridge Start', x: 0, z: 144.0, facing: Math.PI },
    { label: 'Mid Road', x: -9.0, z: 14.0, facing: Math.PI },
    { label: 'Pearl Sign', x: 7.0, z: -144.0, facing: Math.PI },
  ],
  parkingLot: [
    { label: 'Arrival Spawn', x: 0.9, z: 3.6, facing: Math.PI - 0.28 },
    { label: 'Lot Center', x: 0, z: 0, facing: Math.PI },
    { label: 'Lamp Post', x: 6.8, z: -5.2, facing: Math.PI },
  ],
}

let devAudioMuted = false

function clearNervousAttr() {
  if (typeof document !== 'undefined') delete document.documentElement.dataset.nervous
}

function formatXyz() {
  return {
    x: runtime.playerPos.x.toFixed(2),
    y: runtime.playerPos.y.toFixed(2),
    z: runtime.playerPos.z.toFixed(2),
  }
}

function clampToBounds(x: number, z: number): [number, number] {
  if (runtime.devNoclip) return [x, z]
  return [
    Math.min(runtime.bounds.maxX - 0.5, Math.max(runtime.bounds.minX + 0.5, x)),
    Math.min(runtime.bounds.maxZ - 0.5, Math.max(runtime.bounds.minZ + 0.5, z)),
  ]
}

function SliderRow({
  label,
  ariaLabel,
  min,
  max,
  step,
  value,
  display,
  onChange,
}: {
  label: string
  ariaLabel: string
  min: number
  max: number
  step: number
  value: number
  display: string
  onChange: (value: number) => void
}) {
  return (
    <div className="debug__slider-row">
      <span className="debug__slider-label">{label}</span>
      <input
        type="range"
        aria-label={ariaLabel}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number.parseFloat(e.target.value))}
      />
      <span className="debug__slider-val">{display}</span>
    </div>
  )
}

function StatRow({ label, value, title }: { label: string; value: string; title?: string }) {
  return (
    <div className="debug__stat" title={title}>
      <span className="debug__stat-label">{label}</span>
      <span className="debug__stat-val">{value}</span>
    </div>
  )
}

/**
 * Interactive Developer Suite. Available in both dev and production/`.app`
 * builds via Shift+` / F3 or the Pause Menu, while keeping automated E2E
 * window probes strictly gated behind `VITE_ENABLE_DEBUG_TOOLS === 'true'`.
 */
export function DebugPanel() {
  const [open, setOpen] = useState(false)
  const [barHidden, setBarHidden] = useState(false)
  const [compact, setCompact] = useState(false)
  const [tab, setTab] = useState<TabId>('teleport')
  const [notice, setNotice] = useState('')
  const [muted, setMuted] = useState(devAudioMuted)
  const [xyzDraft, setXyzDraft] = useState(formatXyz)
  const dirtyXyzRef = useRef(false)
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [, force] = useState(0)

  const phase = useGame((s) => s.phase)
  const save = useGame((s) => s.save)
  const settings = useGame((s) => s.settings)
  const fade = useGame((s) => s.fade)
  const cinematic = useGame((s) => s.cinematic)
  const setChapter = useGame((s) => s.setChapter)
  const setPhase = useGame((s) => s.setPhase)
  const collectMemory = useGame((s) => s.collectMemory)
  const completeTownTask = useGame((s) => s.completeTownTask)
  const completeConstellation = useGame((s) => s.completeConstellation)
  const markReachedParkingLot = useGame((s) => s.markReachedParkingLot)
  const markEndingComplete = useGame((s) => s.markEndingComplete)
  const setEndingActive = useGame((s) => s.setEndingActive)
  const resetProgress = useGame((s) => s.resetProgress)
  const newGame = useGame((s) => s.newGame)
  const goToTitle = useGame((s) => s.goToTitle)
  const updateSettings = useGame((s) => s.updateSettings)

  const tick = useCallback(() => force((n) => n + 1), [])

  const showNotice = useCallback((msg: string) => {
    setNotice(msg)
    if (noticeTimer.current) clearTimeout(noticeTimer.current)
    noticeTimer.current = setTimeout(() => setNotice(''), 2600)
  }, [])

  // Debug-only probes for automated tests. Strictly gated on compile-time ENABLED.
  useEffect(() => {
    if (!ENABLED) return
    const w = window as unknown as Record<string, unknown>
    w.__cp = runtime.playerPos
    w.__cpRuntime = runtime
    w.__cpStore = useGame.getState()
    const unsub = useGame.subscribe((st) => {
      w.__cpStore = st
    })
    return () => {
      unsub()
      delete w.__cp
      delete w.__cpRuntime
      delete w.__cpStore
    }
  }, [])

  // Keyboard toggle (` / Shift+` / F3) + PauseMenu custom event in all builds.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat) return
      const target = e.target as HTMLElement | null
      const inInput = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA'
      const isPlainBackquote = (e.code === 'Backquote' || e.key === '`') && !inInput
      const isBackquoteToggle = (e.code === 'Backquote' || e.key === '~') && e.shiftKey
      const isF3 = e.code === 'F3' || e.key === 'F3'
      if (isBackquoteToggle || isPlainBackquote || isF3) {
        e.preventDefault()
        e.stopPropagation()
        setBarHidden(false)
        setOpen((v) => !v)
      }
    }
    const onToggleEvent = (e: Event) => {
      const detail = (e as CustomEvent<{ open?: boolean } | undefined>).detail
      setBarHidden(false)
      setOpen((v) => (typeof detail?.open === 'boolean' ? detail.open : !v))
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('cheetah:toggle-debug', onToggleEvent)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('cheetah:toggle-debug', onToggleEvent)
    }
  }, [])

  useEffect(() => {
    if (!open) return
    if (!dirtyXyzRef.current) setXyzDraft(formatXyz())
    const id = setInterval(() => {
      if (!dirtyXyzRef.current) setXyzDraft(formatXyz())
      force((n) => n + 1)
    }, 250)
    return () => clearInterval(id)
  }, [open])

  useEffect(
    () => () => {
      if (noticeTimer.current) clearTimeout(noticeTimer.current)
    },
    [],
  )

  const chapter = save.chapter

  const resetTransientSceneState = () => {
    director.cancel()
    setEndingActive(false)
    clearNervousAttr()
    window.dispatchEvent(new CustomEvent('cheetah:run-complete', { detail: { active: false } }))
    dirtyXyzRef.current = false
  }

  const jump = (c: ChapterId) => {
    resetTransientSceneState()
    const st = useGame.getState()
    st.recoverControl()
    st.setFade(0)
    if (st.phase !== 'playing') setPhase('playing')
    setTimeout(() => {
      setChapter(c)
      showNotice(`Loaded ${c}`)
    }, 30)
  }

  if (!open) {
    if (phase === 'boot' || barHidden) return null
    return (
      <div
        className="debug-dock"
        data-testid="debug-dock"
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="debug-dock__open"
          onClick={() => setOpen(true)}
          title="Open Dev Suite (` / Shift+` / F3)"
        >
          DEV ~
        </button>
        <button
          type="button"
          className="debug-dock__pill debug-dock__pill--rowan"
          data-testid="debug-dock-storm-road"
          data-active={chapter === 'stormRoad' && phase === 'playing'}
          onClick={() => jump('stormRoad')}
          title="Jump straight to Level 3 (Harbor Park) as playable Rowan"
        >
          ▶ 3 · Rowan (Harbor Park)
        </button>
        <button
          type="button"
          className="debug-dock__pill debug-dock__pill--rowan"
          data-testid="debug-dock-signal-decay"
          data-active={chapter === 'signalDecay' && phase === 'playing'}
          onClick={() => jump('signalDecay')}
          title="Jump straight to Level 3.5 (Signal Decay, the physics level)"
        >
          ▶ 3.5 · Signal Decay
        </button>
        <button
          type="button"
          className="debug-dock__pill debug-dock__pill--rowan"
          data-testid="debug-dock-after-rain"
          data-active={chapter === 'afterRain' && phase === 'playing'}
          onClick={() => jump('afterRain')}
          title="Jump straight to Level 4 (The Quiet Hours)"
        >
          ▶ 4 · Quiet Hours
        </button>
        <button
          type="button"
          className="debug-dock__pill debug-dock__pill--pearl"
          data-testid="debug-dock-pearl"
          data-active={chapter === 'parkingLot' && phase === 'playing'}
          onClick={() => jump('parkingLot')}
          title="Jump to remade 2030 PEARL Final Level"
        >
          ▶ PEARL (2030)
        </button>
        <button
          type="button"
          className="debug-dock__hide"
          aria-label="Hide dev bar"
          title="Hide dev bar (` or F3 to restore)"
          onClick={() => setBarHidden(true)}
        >
          ×
        </button>
      </div>
    )
  }

  const startArrivalIntro = () => {
    resetTransientSceneState()
    audio.stopAll(0.4)
    newGame()
    showNotice('Arrival snow intro started')
  }

  const warpTo = (x: number, z: number, facing?: number, yOverride?: number) => {
    const [cx, cz] = clampToBounds(x, z)
    const sampled = runtime.sampleHeight(cx, cz)
    const fallbackY = Number.isFinite(sampled) ? sampled : runtime.playerPos.y
    const y = yOverride !== undefined && Number.isFinite(yOverride) ? yOverride : fallbackY
    runtime.playerPos.set(cx, y, cz)
    if (facing !== undefined && Number.isFinite(facing)) {
      runtime.playerFacing = facing
      runtime.camYaw = facing + Math.PI
    }
    if (yOverride === undefined || Math.abs(yOverride - fallbackY) < 0.05) {
      runtime.movementResetEpoch += 1
    }
    dirtyXyzRef.current = false
    setXyzDraft({ x: cx.toFixed(2), y: y.toFixed(2), z: cz.toFixed(2) })
    showNotice(`Warped → ${cx.toFixed(1)}, ${y.toFixed(1)}, ${cz.toFixed(1)}`)
    tick()
  }

  const snapToGround = () => {
    const gy = runtime.sampleHeight(runtime.playerPos.x, runtime.playerPos.z)
    if (Number.isFinite(gy)) runtime.playerPos.y = gy
    runtime.movementResetEpoch += 1
    dirtyXyzRef.current = false
    setXyzDraft(formatXyz())
    showNotice(`Snapped Y → ${runtime.playerPos.y.toFixed(2)}`)
    tick()
  }

  const warpCustomXyz = () => {
    const nx = Number.parseFloat(xyzDraft.x)
    const ny = Number.parseFloat(xyzDraft.y)
    const nz = Number.parseFloat(xyzDraft.z)
    warpTo(
      Number.isFinite(nx) ? nx : runtime.playerPos.x,
      Number.isFinite(nz) ? nz : runtime.playerPos.z,
      undefined,
      Number.isFinite(ny) ? ny : runtime.playerPos.y,
    )
  }

  const teleportToObjective = () => {
    const obj = runtime.objective
    if (!obj) return showNotice('No active objective')
    const dx = runtime.playerPos.x - obj.x
    const dz = runtime.playerPos.z - obj.z
    const d = Math.hypot(dx, dz)
    const tx = d > 0.05 ? obj.x + (dx / d) * 1.35 : obj.x
    const tz = d > 0.05 ? obj.z + (dz / d) * 1.35 : obj.z + 1.35
    warpTo(tx, tz, Math.atan2(obj.x - tx, obj.z - tz))
  }

  const teleportToBiscuit = () => {
    const dPos = runtime.biscuitPosition
    if (!dPos) return showNotice('Biscuit not present in scene')
    const tx = dPos.x + 1.6
    const tz = dPos.z + 1.6
    warpTo(tx, tz, Math.atan2(dPos.x - tx, dPos.z - tz))
  }

  const teleportToClosestInteractable = () => {
    const items = [...runtime.interactables.values()]
    if (!items.length) return showNotice('No interactables in scene')
    const enabledItems = items.filter((item) => item.enabled?.() ?? true)
    const pool = enabledItems.length ? enabledItems : items
    let best = pool[0]
    let bestDist = Infinity
    for (const item of pool) {
      const dist = Math.hypot(
        item.position[0] - runtime.playerPos.x,
        item.position[2] - runtime.playerPos.z,
      )
      if (dist < bestDist) {
        bestDist = dist
        best = item
      }
    }
    const dx = runtime.playerPos.x - best.position[0]
    const dz = runtime.playerPos.z - best.position[2]
    const len = Math.hypot(dx, dz)
    const stepOut = Math.min(1.3, Math.max(0.65, best.radius * 0.55))
    const tx = len > 0.05 ? best.position[0] + (dx / len) * stepOut : best.position[0]
    const tz = len > 0.05 ? best.position[2] + (dz / len) * stepOut : best.position[2] + stepOut
    warpTo(tx, tz, Math.atan2(best.position[0] - tx, best.position[2] - tz))
  }

  const recoverMovement = () => {
    const result = recoverPlayerMovement()
    const detail = result.releasedHolds.length
      ? `released ${result.releasedHolds.join(', ')}`
      : 'controls cleared'
    showNotice(`Movement reset — ${detail}`)
    tick()
  }

  const unlockAllMemories = () => {
    MEMORIES.forEach((m) => collectMemory(m.id))
    showNotice(`Memories unlocked (${MEMORIES.length}/${MEMORIES.length})`)
  }

  const triggerEndingOverlay = () => {
    if (useGame.getState().phase !== 'playing') setPhase('playing')
    useGame.getState().setFade(0)
    setEndingActive(true)
    showNotice('Ending overlay triggered')
  }

  const copyState = () => {
    const payload = {
      chapter,
      phase,
      pos: [
        Number(runtime.playerPos.x.toFixed(3)),
        Number(runtime.playerPos.y.toFixed(3)),
        Number(runtime.playerPos.z.toFixed(3)),
      ],
      facing: Number(runtime.playerFacing.toFixed(3)),
      camYaw: Number(runtime.camYaw.toFixed(3)),
      camPitch: Number(runtime.camPitch.toFixed(3)),
      fps: Math.round(runtime.fps),
      frameMs: Number(runtime.frameMs.toFixed(1)),
      quality: runtime.activeQuality,
      dev: {
        speedMult: runtime.devSpeedMult,
        noclip: runtime.devNoclip,
        showColliders: runtime.devShowColliders,
        showOriginGrid: runtime.devShowOriginGrid,
        camDistance: runtime.devCamDistanceOverride,
        fovOffset: runtime.devFovOffset,
      },
      memories: save.memories.length,
      townTasks: save.townTasks.length,
      constellations: save.constellations.length,
      holds: [...runtime.controlHolds],
    }
    const text = JSON.stringify(payload, null, 2)
    if (!navigator.clipboard?.writeText) return showNotice('Clipboard unavailable')
    void navigator.clipboard.writeText(text).then(
      () => showNotice('Copied state JSON'),
      () => showNotice('Clipboard unavailable'),
    )
  }

  const clearHudLabels = () => {
    const st = useGame.getState()
    st.clearChapterCard()
    st.setNarration(null)
    st.clearWhisper()
    st.clearToast()
    st.setPrompt(null)
    st.setInterstitial(null)
    showNotice('Cleared HUD labels')
  }

  const toggleNervous = () => {
    const root = document.documentElement
    const next = root.dataset.nervous !== 'true'
    if (next) root.dataset.nervous = 'true'
    else delete root.dataset.nervous
    showNotice(`Nervous vignette ${next ? 'ON' : 'OFF'}`)
    tick()
  }

  const toggleMute = () => {
    devAudioMuted = !devAudioMuted
    audio.setMuted(devAudioMuted)
    setMuted(devAudioMuted)
    showNotice(devAudioMuted ? 'Audio muted' : 'Audio unmuted')
  }

  const onPanelKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null
    if (!target || target.tagName !== 'INPUT') return
    if ((e.code === 'Backquote' && e.shiftKey) || e.code === 'F3') return
    e.stopPropagation()
    if (e.code === 'Enter' && (target as HTMLInputElement).type !== 'range') {
      warpCustomXyz()
      target.blur()
    } else if (e.code === 'Escape') {
      target.blur()
    }
  }

  const onPanelKeyUp = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement | null)?.tagName === 'INPUT') e.stopPropagation()
  }

  const landmarks = CHAPTER_LANDMARKS[chapter] ?? []
  const sortedInteractables = [...runtime.interactables.values()]
    .map((item) => ({
      item,
      dist: Math.hypot(
        item.position[0] - runtime.playerPos.x,
        item.position[2] - runtime.playerPos.z,
      ),
      enabled: item.enabled?.() ?? true,
    }))
    .sort((a, b) => a.dist - b.dist)

  const nervousOn =
    typeof document !== 'undefined' && document.documentElement.dataset.nervous === 'true'
  const facingDeg = Math.round((((runtime.playerFacing * 180) / Math.PI) % 360 + 360) % 360)

  return (
    <div
      className="debug"
      data-testid="debug-panel"
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={onPanelKeyDown}
      onKeyUp={onPanelKeyUp}
    >
      {/* Close × button MUST remain the first <button> in DOM order */}
      <div className="debug__header">
        <div className="debug__title-wrap">
          <strong className="debug__title">DEV SUITE</strong>
          <span className="debug__badge">
            {phase === 'playing' ? chapter : `${phase}·${chapter}`}
          </span>
        </div>
        <button
          type="button"
          className="debug__close"
          aria-label="Close developer panel"
          title="Close (⇧` / F3)"
          onClick={() => setOpen(false)}
        >
          ×
        </button>
      </div>

      <div className="debug__micro">
        <div className="debug__micro-stats">
          <span>
            <strong>{runtime.fps.toFixed(0)}</strong> fps
          </span>
          <span>{runtime.frameMs.toFixed(1)}ms</span>
          <span>
            {runtime.playerPos.x.toFixed(1)},{runtime.playerPos.y.toFixed(1)},
            {runtime.playerPos.z.toFixed(1)}
          </span>
          <span>{runtime.activeQuality}</span>
          {runtime.devNoclip ? <strong>NOCLIP</strong> : null}
          {runtime.devSpeedMult !== 1 ? <strong>{runtime.devSpeedMult.toFixed(1)}x</strong> : null}
          {runtime.devShowColliders ? <strong>COL</strong> : null}
        </div>
        <div className="debug__micro-actions">
          <button type="button" onClick={copyState} title="Copy state & position JSON">
            Copy
          </button>
          <button
            type="button"
            onClick={() => setCompact((v) => !v)}
            title={compact ? 'Expand controls' : 'Minimize to telemetry bar'}
          >
            {compact ? 'Expand' : 'Compact'}
          </button>
        </div>
      </div>

      {notice ? (
        <div className="debug__notice" role="status">
          {notice}
        </div>
      ) : null}

      {!compact ? (
        <>
          <div className="debug__tabs" role="tablist" aria-label="Developer sections">
            {(
              [
                ['teleport', 'Teleport'],
                ['player', 'Player'],
                ['story', 'Story & UI'],
                ['system', 'System'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                className="debug__tab"
                aria-selected={tab === id}
                data-active={tab === id}
                onClick={() => setTab(id)}
              >
                {label}
              </button>
            ))}
          </div>

          {tab === 'teleport' ? (
            <div>
              <h4>Quick Actions</h4>
              <div className="debug__grid-2">
                <button type="button" data-testid="debug-reset-movement" onClick={recoverMovement}>
                  Reset movement
                </button>
                <button type="button" onClick={() => director.skip()}>
                  Skip Cinematic
                </button>
                <button
                  type="button"
                  data-testid="debug-unlock-memories"
                  onClick={unlockAllMemories}
                >
                  Unlock all memories
                </button>
                <button type="button" data-testid="debug-ending" onClick={triggerEndingOverlay}>
                  Trigger Ending
                </button>
                <button
                  type="button"
                  onClick={() => {
                    resetTransientSceneState()
                    audio.stopAll(0.5)
                    goToTitle()
                  }}
                >
                  Go to Title
                </button>
                <button type="button" onClick={() => jump(chapter)}>
                  Reload Chapter
                </button>
              </div>

              <h4>Chapters</h4>
              <div className="debug__grid-2">
                {PLAYABLE_CHAPTERS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    data-testid={`debug-jump-${c}`}
                    data-on={c === chapter && phase === 'playing'}
                    data-featured={c === 'stormRoad' || c === 'parkingLot' ? 'true' : undefined}
                    onClick={() => jump(c)}
                  >
                    → {CHAPTER_LABELS[c] ?? c}
                  </button>
                ))}
              </div>
              <details className="debug__legacy">
                <summary>Archive / Early Story Scenes</summary>
                <div className="debug__grid-2" style={{ marginTop: 4 }}>
                  {LEGACY_CHAPTERS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      data-testid={`debug-jump-${c}`}
                      data-on={c === chapter && phase === 'playing'}
                      onClick={() => jump(c)}
                    >
                      → {CHAPTER_LABELS[c] ?? c}
                    </button>
                  ))}
                </div>
              </details>
              <button type="button" style={{ marginTop: 4 }} onClick={startArrivalIntro}>
                Start Arrival Snow Intro
              </button>

              <h4>Context Landmarks ({chapter})</h4>
              <div className="debug__grid-3" style={{ marginBottom: 4 }}>
                <button
                  type="button"
                  disabled={!runtime.objective}
                  title={runtime.objectiveLabel ?? 'No objective'}
                  onClick={teleportToObjective}
                >
                  → Objective
                </button>
                <button type="button" disabled={!runtime.biscuitPosition} onClick={teleportToBiscuit}>
                  → Biscuit
                </button>
                <button
                  type="button"
                  disabled={!runtime.interactables.size}
                  onClick={teleportToClosestInteractable}
                >
                  → Closest
                </button>
              </div>
              {landmarks.length ? (
                <div className="debug__grid-2">
                  {landmarks.map((lm) => (
                    <button
                      key={lm.label}
                      type="button"
                      onClick={() => warpTo(lm.x, lm.z, lm.facing)}
                    >
                      {lm.label}
                    </button>
                  ))}
                </div>
              ) : null}

              <h4>Coordinates &amp; Nudge</h4>
              <div className="debug__inputs">
                {(['x', 'y', 'z'] as const).map((axis) => (
                  <label key={axis} className="debug__field">
                    <span>{axis.toUpperCase()}</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      aria-label={`Coordinate ${axis.toUpperCase()}`}
                      value={xyzDraft[axis]}
                      onFocus={() => {
                        dirtyXyzRef.current = true
                      }}
                      onChange={(e) => {
                        dirtyXyzRef.current = true
                        const v = e.target.value
                        setXyzDraft((prev) => ({ ...prev, [axis]: v }))
                      }}
                    />
                  </label>
                ))}
              </div>
              <div className="debug__grid-2" style={{ marginBottom: 4 }}>
                <button type="button" className="debug__btn--center" onClick={warpCustomXyz}>
                  Warp XYZ
                </button>
                <button type="button" className="debug__btn--center" onClick={snapToGround}>
                  Snap to Ground
                </button>
              </div>
              {NUDGE_STEPS.map((step, idx) => (
                <div
                  key={step}
                  className="debug__grid-4"
                  style={idx === 0 ? { marginBottom: 4 } : undefined}
                >
                  {(
                    [
                      [`N -${step}m`, 0, -step],
                      [`S +${step}m`, 0, step],
                      [`W -${step}m`, -step, 0],
                      [`E +${step}m`, step, 0],
                    ] as const
                  ).map(([label, dx, dz]) => (
                    <button
                      key={label}
                      type="button"
                      className="debug__btn--center"
                      onClick={() => warpTo(runtime.playerPos.x + dx, runtime.playerPos.z + dz)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              ))}

              <h4>Nearby Interactables ({sortedInteractables.length})</h4>
              <div className="debug__interactables">
                {sortedInteractables.length === 0 ? (
                  <StatRow label="None registered" value="—" />
                ) : (
                  sortedInteractables.map(({ item, dist, enabled }) => (
                    <div key={item.id} className="debug__interactable">
                      <div className="debug__interactable-info">
                        <div className="debug__interactable-title">
                          {item.id}
                          {item.label ? ` · ${item.label}` : ''}
                        </div>
                        <div className="debug__interactable-meta">
                          {dist.toFixed(1)}m / r{item.radius.toFixed(1)} · {item.verb} ·{' '}
                          {enabled ? 'enabled' : 'disabled'}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          item.onInteract()
                          showNotice(`Triggered ${item.id}`)
                          tick()
                        }}
                      >
                        Trigger
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          ) : null}

          {tab === 'player' ? (
            <div>
              <h4>Movement Speed ({runtime.devSpeedMult.toFixed(1)}x)</h4>
              <div className="debug__grid-5">
                {SPEED_PRESETS.map((mult) => (
                  <button
                    key={mult}
                    type="button"
                    className="debug__btn--center"
                    data-on={Math.abs(runtime.devSpeedMult - mult) < 0.01}
                    onClick={() => {
                      runtime.devSpeedMult = mult
                      tick()
                    }}
                  >
                    {mult}x
                  </button>
                ))}
              </div>
              <SliderRow
                label="Speed"
                ariaLabel="Speed multiplier"
                min={0.2}
                max={8}
                step={0.1}
                value={runtime.devSpeedMult}
                display={`${runtime.devSpeedMult.toFixed(1)}x`}
                onChange={(v) => {
                  runtime.devSpeedMult = v
                  tick()
                }}
              />

              <h4>Physics &amp; World Overlays</h4>
              <div className="debug__grid-2">
                <button
                  type="button"
                  data-on={runtime.devNoclip}
                  onClick={() => {
                    runtime.devNoclip = !runtime.devNoclip
                    tick()
                  }}
                >
                  No-Clip / Wall Bypass: {runtime.devNoclip ? 'ON' : 'OFF'}
                </button>
                <button
                  type="button"
                  data-on={runtime.devShowColliders}
                  onClick={() => {
                    runtime.devShowColliders = !runtime.devShowColliders
                    tick()
                  }}
                >
                  3D Colliders &amp; Obj: {runtime.devShowColliders ? 'ON' : 'OFF'}
                </button>
              </div>
              <button
                type="button"
                style={{ marginTop: 4 }}
                data-on={runtime.devShowOriginGrid}
                onClick={() => {
                  runtime.devShowOriginGrid = !runtime.devShowOriginGrid
                  tick()
                }}
              >
                Origin Grid &amp; Axes: {runtime.devShowOriginGrid ? 'ON' : 'OFF'}
              </button>

              <h4>Camera Overrides</h4>
              <div className="debug__grid-5">
                {CAM_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    className="debug__btn--center"
                    data-on={runtime.devCamDistanceOverride === p.value}
                    onClick={() => {
                      runtime.devCamDistanceOverride = p.value
                      tick()
                    }}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <SliderRow
                label="Distance"
                ariaLabel="Camera distance override"
                min={1.2}
                max={40}
                step={0.2}
                value={runtime.devCamDistanceOverride ?? runtime.camDistanceTarget}
                display={
                  runtime.devCamDistanceOverride === null
                    ? 'Auto'
                    : `${runtime.devCamDistanceOverride.toFixed(1)}m`
                }
                onChange={(v) => {
                  runtime.devCamDistanceOverride = v
                  tick()
                }}
              />
              <SliderRow
                label="FOV Offset"
                ariaLabel="FOV offset"
                min={-15}
                max={25}
                step={1}
                value={runtime.devFovOffset}
                display={
                  runtime.devFovOffset > 0 ? `+${runtime.devFovOffset}°` : `${runtime.devFovOffset}°`
                }
                onChange={(v) => {
                  runtime.devFovOffset = v
                  tick()
                }}
              />
              <button
                type="button"
                style={{ marginTop: 6 }}
                className="debug__btn--center"
                onClick={() => {
                  runtime.resetDevOverrides()
                  showNotice('Reset dev overrides')
                  tick()
                }}
              >
                Reset Dev Overrides
              </button>
            </div>
          ) : null}

          {tab === 'story' ? (
            <div>
              <h4>Save &amp; Progress Cheats</h4>
              <div className="debug__grid-2">
                <button type="button" onClick={unlockAllMemories}>
                  Unlock memories ({save.memories.length}/{MEMORIES.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    ;['recipe', 'flowers', 'letter'].forEach(completeTownTask)
                    showNotice('Completed town tasks')
                  }}
                >
                  Complete town tasks
                </button>
                <button
                  type="button"
                  onClick={() => {
                    CONSTELLATIONS.forEach((c) => completeConstellation(c.id))
                    showNotice('Completed constellations')
                  }}
                >
                  Complete constellations
                </button>
                <button
                  type="button"
                  onClick={() => {
                    markReachedParkingLot()
                    showNotice('Marked reached parking lot')
                  }}
                >
                  Set Reaching Lot
                </button>
                <button
                  type="button"
                  onClick={() => {
                    markEndingComplete()
                    showNotice('Marked ending complete')
                  }}
                >
                  Mark Ending Complete
                </button>
                <button
                  type="button"
                  className="debug__btn--danger"
                  onClick={() => {
                    resetProgress()
                    showNotice('Save reset')
                  }}
                >
                  Reset save
                </button>
              </div>

              <h4>UI &amp; Overlay Controls</h4>
              <div className="debug__grid-2">
                <button type="button" onClick={() => useGame.getState().setFade(0)}>
                  Clear Black Fade (0)
                </button>
                <button type="button" onClick={() => useGame.getState().setFade(1)}>
                  Force Black Fade (1)
                </button>
                <button type="button" onClick={() => useGame.getState().endDialogue()}>
                  End Dialogue
                </button>
                <button type="button" onClick={clearHudLabels}>
                  Clear HUD Labels
                </button>
                <button
                  type="button"
                  onClick={() => {
                    runtime.questGuideSeconds = 12
                    audio.cue('chime')
                    showNotice('Guide wisp lit (12s)')
                    tick()
                  }}
                >
                  Summon Guide Wisp (Q)
                </button>
                <button type="button" data-on={nervousOn} onClick={toggleNervous}>
                  Nervous Vignette: {nervousOn ? 'ON' : 'OFF'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const card = CHAPTER_TITLES[chapter]
                    useGame
                      .getState()
                      .showChapterCard(
                        card?.title || 'Test Chapter Card',
                        card?.subtitle || 'developer preview',
                      )
                  }}
                >
                  Test Chapter Card
                </button>
                <button
                  type="button"
                  onClick={() =>
                    useGame
                      .getState()
                      .showWhisper('still... only a few steps behind', 'love')
                  }
                >
                  Test Whisper
                </button>
              </div>

              <h4>State Inspector</h4>
              <StatRow label="chapter / phase" value={`${chapter} / ${phase}`} />
              <StatRow
                label={`holds (${runtime.controlHolds.size})`}
                value={runtime.controlHolds.size ? [...runtime.controlHolds].join(', ') : 'none'}
              />
              <StatRow
                label="fade / cinematic"
                value={`${fade.toFixed(2)} / ${cinematic ? 'active' : 'idle'}`}
              />
              <StatRow
                label="memories / tasks / stars"
                value={`${save.memories.length}/${MEMORIES.length} · ${save.townTasks.length} · ${save.constellations.length}/${CONSTELLATIONS.length}`}
              />
              <StatRow label="playedSeconds" value={`${save.playedSeconds.toFixed(1)}s`} />
            </div>
          ) : null}

          {tab === 'system' ? (
            <div>
              <h4>Performance Telemetry</h4>
              <StatRow
                label="FPS / Frame ms"
                value={`${runtime.fps.toFixed(0)} fps · ${runtime.frameMs.toFixed(1)} ms`}
              />
              <StatRow
                label="Draws / Tris / Shaders"
                value={`${runtime.drawCalls} · ${(runtime.triangles / 1000).toFixed(1)}k · ${runtime.shaderPrograms}`}
              />
              <StatRow
                label="Framebuffer & DPR"
                value={`${runtime.framebufferWidth}×${runtime.framebufferHeight} @${runtime.effectiveDpr.toFixed(2)}`}
              />
              <StatRow
                label="Renderer"
                value={
                  runtime.rendererName.includes('Metal')
                    ? `Metal (${runtime.rendererName})`
                    : runtime.rendererName || '—'
                }
                title={runtime.rendererName}
              />
              <StatRow
                label="Quality / Colliders"
                value={`${runtime.activeQuality} · ${runtime.colliders.length}`}
              />
              <StatRow
                label="Position / Facing"
                value={`${runtime.playerPos.x.toFixed(1)}, ${runtime.playerPos.y.toFixed(1)}, ${runtime.playerPos.z.toFixed(1)} (${facingDeg}°)`}
              />

              <h4>Graphics</h4>
              <div className="debug__grid-4" style={{ marginBottom: 4 }}>
                {(['auto', 'low', 'medium', 'high'] as const satisfies readonly QualityPreset[]).map(
                  (q) => (
                    <button
                      key={q}
                      type="button"
                      className="debug__btn--center"
                      data-on={settings.quality === q}
                      onClick={() => updateSettings({ quality: q })}
                    >
                      {q}
                    </button>
                  ),
                )}
              </div>
              <SliderRow
                label="Res Scale"
                ariaLabel="Resolution scale"
                min={0.5}
                max={1.35}
                step={0.05}
                value={settings.resolutionScale}
                display={`${Math.round(settings.resolutionScale * 100)}%`}
                onChange={(v) => updateSettings({ resolutionScale: v })}
              />
              <SliderRow
                label="Foliage"
                ariaLabel="Foliage density"
                min={0.2}
                max={1}
                step={0.1}
                value={settings.foliageDensity}
                display={`${Math.round(settings.foliageDensity * 100)}%`}
                onChange={(v) => updateSettings({ foliageDensity: v })}
              />
              <div className="debug__grid-3" style={{ margin: '4px 0' }}>
                {(['off', 'low', 'high'] as const).map((sh) => (
                  <button
                    key={sh}
                    type="button"
                    className="debug__btn--center"
                    data-on={settings.shadows === sh}
                    onClick={() => updateSettings({ shadows: sh })}
                  >
                    Shad: {sh}
                  </button>
                ))}
              </div>
              <div className="debug__grid-2">
                <button
                  type="button"
                  data-on={settings.bloom}
                  onClick={() => updateSettings({ bloom: !settings.bloom })}
                >
                  Bloom: {settings.bloom ? 'ON' : 'OFF'}
                </button>
                <button
                  type="button"
                  data-on={settings.showCompass}
                  onClick={() => updateSettings({ showCompass: !settings.showCompass })}
                >
                  Compass: {settings.showCompass ? 'ON' : 'OFF'}
                </button>
              </div>

              <h4>Audio</h4>
              <button
                type="button"
                style={{ marginBottom: 4 }}
                data-on={muted}
                onClick={toggleMute}
              >
                {muted ? 'Unmute All Audio' : 'Mute All Audio'}
              </button>
              {(
                [
                  ['Master', 'masterVolume'],
                  ['Music', 'musicVolume'],
                  ['Ambience', 'ambienceVolume'],
                  ['SFX', 'sfxVolume'],
                ] as const
              ).map(([label, key]) => (
                <SliderRow
                  key={key}
                  label={label}
                  ariaLabel={`${label} volume`}
                  min={0}
                  max={1}
                  step={0.05}
                  value={settings[key]}
                  display={`${Math.round(settings[key] * 100)}%`}
                  onChange={(v) => updateSettings({ [key]: v })}
                />
              ))}
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  )
}
