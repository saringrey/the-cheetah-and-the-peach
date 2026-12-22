import { useEffect, useRef, useState } from 'react'
import { useGame } from '../store/gameStore'
import { runtime } from '../store/runtime'
import { frameInput } from '../game/input/frame'

/**
 * The compass strip: a shallow band across the top of the screen showing which
 * way things lie, and the paper star that lights it up.
 *
 * A bearing strip rather than a dial, because a strip maps directly onto what
 * the player can see — a marker sitting a third of the way across the band is a
 * third of the way across the view. A round dial makes you translate.
 *
 * Two markers ride it. **Home** is wherever the chapter wants her next: the lit
 * windows, the lantern, the way on. **Biscuit** appears when the dog is in the
 * region at all, so he can be found without wandering. Home is always shown;
 * Biscuit only while the star is lit, so the strip stays quiet by default.
 *
 * ## Why this samples instead of subscribing
 *
 * Bearings come from `runtime`, which is mutable per-frame state that must never
 * trigger a React re-render. So this polls it on its own clock — twelve times a
 * second, fast enough that the markers glide rather than step, and about a
 * fifteenth the cost of doing it per frame. Nothing here writes to `runtime`.
 */

/** Samples per second. Low on purpose — see the note above. */
const SAMPLE_HZ = 12

/** Half-width of the strip's field of view, in degrees either side of centre. */
const STRIP_HALF_FOV = 84

interface Mark {
  /** Screen-relative bearing in degrees; 0 is straight ahead. */
  bearing: number
  metres: number
}

interface Reading {
  home: Mark | null
  biscuit: Mark | null
  /** The scene's own words for what Home looks like right now. */
  homeNote: string | null
  /** Seconds left on the summoned guide, 0 when the star is not lit. */
  lit: number
  /** 0..1 interference driven by The Storm Road; 0 in every other chapter. */
  glitch: number
  /** Needle jitter offset in degrees while glitching. */
  jitterDeg: number
  /** True during intermittent signal-drop pulses while glitching. */
  signalLost: boolean
}

const IDLE: Reading = {
  home: null,
  biscuit: null,
  homeNote: null,
  lit: 0,
  glitch: 0,
  jitterDeg: 0,
  signalLost: false,
}

/** Bearing and distance from the player to a world point, camera-relative. */
function markFor(x: number, z: number): Mark {
  const dx = x - runtime.playerPos.x
  const dz = z - runtime.playerPos.z

  // Relative to the CAMERA, not to her facing: the strip has to agree with what
  // the player can see, and the player sees through the camera. Screen-forward
  // is the negation of the camera's offset direction, the same convention the
  // character controller moves by.
  const forwardX = -Math.sin(runtime.camYaw)
  const forwardZ = -Math.cos(runtime.camYaw)
  const rightX = -forwardZ
  const rightZ = forwardX

  return {
    bearing: (Math.atan2(dx * rightX + dz * rightZ, dx * forwardX + dz * forwardZ) * 180) / Math.PI,
    metres: Math.hypot(dx, dz),
  }
}

function read(now: number): Reading {
  const objective = runtime.objective
  const biscuit = runtime.biscuitPosition
  const glitch = Math.max(0, Math.min(1, runtime.compassGlitch))
  let jitterDeg = 0
  let signalLost = false

  if (glitch > 0.02) {
    const wave =
      Math.sin(now * 0.017) * 0.55 +
      Math.sin(now * 0.043) * 0.3 +
      Math.sin(now * 0.097) * 0.15
    const spike = Math.sin(now * 0.0067) > 0.72 ? 1.8 : 1
    jitterDeg = wave * spike * (3 + glitch * glitch * 22)
    const dropout = Math.sin(now * 0.0029) + Math.sin(now * 0.0071) * 0.65
    signalLost = glitch >= 0.9 || (glitch >= 0.35 && dropout > 1.15 - glitch * 1.45)
  }

  return {
    home: objective ? markFor(objective.x, objective.z) : null,
    biscuit: biscuit ? markFor(biscuit.x, biscuit.z) : null,
    homeNote: runtime.objectiveLabel,
    lit: runtime.questGuideSeconds,
    glitch,
    jitterDeg,
    signalLost,
  }
}

/** Where a bearing sits along the strip, 0..1, or null if it is behind her. */
function offsetOf(bearing: number): number | null {
  if (Math.abs(bearing) > STRIP_HALF_FOV) return null
  return 0.5 + bearing / (STRIP_HALF_FOV * 2)
}

function computePosition(bearing: number): { left: number; pinned: boolean } {
  const offset = offsetOf(bearing)
  const pinned = offset === null
  const left = pinned ? (bearing < 0 ? 0.06 : 0.94) : offset
  return { left, pinned }
}

function sideClassFor(
  left: number,
  preferred?: 'left' | 'right',
): ' is-left' | ' is-right' | '' {
  if (preferred === 'right' && left >= 0.22) return ' is-right'
  if (preferred === 'left' && left <= 0.78) return ' is-left'
  if (left > 0.62) return ' is-right'
  if (left < 0.38) return ' is-left'
  return ''
}

function Marker({
  left,
  pinned,
  sideClass,
  tierClass = '',
  kind,
  label,
  note,
  glitch = 0,
  signalLost = false,
  metres,
}: {
  left: number
  pinned: boolean
  sideClass: string
  tierClass?: string
  kind: 'home' | 'biscuit'
  label: string
  /** Shown under the label while the star is lit. */
  note?: string | null
  glitch?: number
  signalLost?: boolean
  metres: number
}) {
  const distanceText =
    kind === 'home' && glitch >= 0.72
      ? signalLost
        ? 'signal lost'
        : '— —'
      : kind === 'home' && signalLost
        ? '— —'
        : `${Math.round(metres)} m`
  const distanceLost = kind === 'home' && (signalLost || glitch >= 0.72)

  return (
    <div
      className={`compass-strip__mark compass-strip__mark--${kind}${pinned ? ' is-pinned' : ''}${sideClass}${tierClass}`}
      style={{ left: `${(left * 100).toFixed(2)}%` }}
    >
      <span className="compass-strip__glyph">
        {kind === 'home' ? (signalLost && glitch >= 0.72 ? '◌' : '⌂') : '❍'}
      </span>
      <span className="compass-strip__text">
        <span className="compass-strip__label">
          {label}
          <span className={`compass-strip__distance${distanceLost ? ' compass-strip__distance--lost' : ''}`}>
            {distanceText}
          </span>
        </span>
        {note ? <span className="compass-strip__note">{note}</span> : null}
      </span>
    </div>
  )
}

export function Compass() {
  const phase = useGame((s) => s.phase)
  const dialogue = useGame((s) => s.dialogue)
  const cinematic = useGame((s) => s.cinematic)
  const showCompass = useGame((s) => s.settings.showCompass)
  const [reading, setReading] = useState<Reading>(IDLE)
  const frame = useRef(0)

  const active = phase === 'playing' && !dialogue && !cinematic && showCompass

  useEffect(() => {
    if (!active) {
      setReading(IDLE)
      return
    }
    let cancelled = false
    let last = 0
    const step = (now: number) => {
      if (cancelled) return
      if (now - last >= 1000 / SAMPLE_HZ) {
        last = now
        setReading(read(now))
      }
      frame.current = requestAnimationFrame(step)
    }
    frame.current = requestAnimationFrame(step)
    return () => {
      cancelled = true
      cancelAnimationFrame(frame.current)
    }
  }, [active])

  // Nowhere to point: she is busy with something right in front of her.
  if (!active || (!reading.home && !reading.biscuit)) return null

  const lit = reading.lit > 0
  const glitching = reading.glitch > 0.02
  const stripOpacity = glitching
    ? Math.max(0.28, (lit ? 1 : 0.84) - reading.glitch * 0.42 - (reading.signalLost ? 0.16 : 0))
    : undefined
  const questKey = frameInput.usingGamepad ? 'X' : 'Q'

  const homePos = reading.home
    ? computePosition(
        glitching ? reading.home.bearing + reading.jitterDeg : reading.home.bearing,
      )
    : null
  const biscuitPos = lit && reading.biscuit ? computePosition(reading.biscuit.bearing) : null
  const colliding = Boolean(homePos && biscuitPos && Math.abs(homePos.left - biscuitPos.left) < 0.28)
  const biscuitOnLeft = homePos && biscuitPos ? biscuitPos.left <= homePos.left : true

  return (
    <div
      className={`compass-strip${lit ? ' compass-strip--lit' : ''}${reading.glitch > 0.12 ? ' compass-strip--glitch' : ''}${reading.signalLost ? ' compass-strip--lost' : ''}`}
      style={stripOpacity !== undefined ? { opacity: stripOpacity } : undefined}
      aria-live="off"
    >
      <div className="compass-strip__band" aria-hidden="true">
        {/* Ticks give the band a scale, so a marker's drift reads as turning. */}
        {[0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875].map((t) => (
          <i
            key={t}
            className={`compass-strip__tick${t === 0.5 ? ' is-centre' : ''}`}
            style={{ left: `${t * 100}%` }}
          />
        ))}
        {/* Always "Home". Every objective in the game is a step back toward the
            same place, and naming them all that way is the point rather than a
            shortcut — the scene's own phrase rides underneath when she asks. */}
        {reading.home && homePos ? (
          <Marker
            left={homePos.left}
            pinned={homePos.pinned}
            sideClass={sideClassFor(homePos.left, colliding ? (biscuitOnLeft ? 'left' : 'right') : undefined)}
            tierClass={colliding ? ' is-tier-bottom' : ''}
            kind="home"
            label="Home"
            note={lit ? reading.homeNote : null}
            glitch={reading.glitch}
            signalLost={reading.signalLost}
            metres={reading.home.metres}
          />
        ) : null}
        {lit && reading.biscuit && biscuitPos ? (
          <Marker
            left={biscuitPos.left}
            pinned={biscuitPos.pinned}
            sideClass={sideClassFor(biscuitPos.left, colliding ? (biscuitOnLeft ? 'right' : 'left') : undefined)}
            tierClass={colliding ? ' is-tier-top' : ''}
            kind="biscuit"
            label="Biscuit"
            metres={reading.biscuit.metres}
          />
        ) : null}
      </div>

      <div className="compass-strip__star" title={`${questKey} — the paper star`}>
        <span className="compass-strip__starGlyph">✦</span>
        <span className="compass-strip__starKey">{questKey}</span>
      </div>
    </div>
  )
}
