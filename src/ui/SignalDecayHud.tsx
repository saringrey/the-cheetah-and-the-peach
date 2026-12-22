import { useEffect } from 'react'
import { useGame } from '../store/gameStore'
import { PHYSICS_CONTROLS_COPY } from '../content/signalDecay'
import {
  resetSignalDecayState,
  triggerSignalGravityToggle,
  triggerSignalPulse,
  triggerSignalSpawn,
  useSignalDecayTelemetry,
} from './signalDecayState'
import '../styles/signalDecay.css'

const HOTKEYS: Record<string, () => void> = {
  KeyR: triggerSignalPulse,
  KeyG: triggerSignalSpawn,
  KeyT: triggerSignalGravityToggle,
}

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0
}

/**
 * Phosphor-glass physics controls for the Signal Decay level: sector
 * coherence, live bodies, decay, and the three sandbox actions.
 */
export function SignalDecayHud() {
  const phase = useGame((s) => s.phase)
  const chapter = useGame((s) => s.save.chapter)
  const dialogue = useGame((s) => s.dialogue)
  const interstitial = useGame((s) => s.interstitial)
  const endingActive = useGame((s) => s.endingActive)
  const telemetry = useSignalDecayTelemetry()

  const active = phase === 'playing' && chapter === 'signalDecay'
  const modal = dialogue !== null || interstitial !== null || endingActive

  // Hotkeys: only while playing this chapter with nothing modal on screen.
  useEffect(() => {
    if (!active || modal) return
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return
      const action = HOTKEYS[e.code]
      if (!action) return
      const t = e.target
      if (t instanceof HTMLElement) {
        const tag = t.tagName
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable) return
      }
      if (document.querySelector('[role="dialog"]')) return
      action()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, modal])

  // Leaving the chapter clears the telemetry.
  useEffect(() => resetSignalDecayState, [])
  useEffect(() => {
    if (chapter !== 'signalDecay') resetSignalDecayState()
  }, [chapter])

  if (!active || modal) return null

  const t = telemetry
  const decay = clamp01(t.decay)
  const heal = 1 - decay
  const cooldown = clamp01(t.pulseCooldown)
  const ready = cooldown >= 0.999
  const pips = Array.from({ length: Math.max(1, t.sectorsTotal) }, (_, i) => i < t.coherence)

  return (
    <div className="signal-hud" data-testid="signal-decay-hud" role="group" aria-label="Signal Decay controls">
      <div className="signal-hud__readout">
        <div className="signal-hud__stat">
          <span className="signal-hud__label">{PHYSICS_CONTROLS_COPY.coherenceLabel}</span>
          <span className="signal-hud__value">
            {t.coherence}/{t.sectorsTotal}
          </span>
          <span className="signal-hud__pips" aria-hidden="true">
            {pips.map((on, i) => (
              <i key={i} className="signal-hud__pip" data-on={on} />
            ))}
          </span>
        </div>
        <div className="signal-hud__stat">
          <span className="signal-hud__label">Bodies</span>
          <span className="signal-hud__value">
            {t.awake}/{t.bodies}
          </span>
        </div>
        <div className="signal-hud__stat signal-hud__stat--decay">
          <span className="signal-hud__label">Decay</span>
          <span className="signal-hud__value">{Math.round(decay * 100)}%</span>
          <span
            className="signal-hud__bar"
            role="progressbar"
            aria-label="Decay"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(decay * 100)}
          >
            <i
              className="signal-hud__bar-fill"
              style={{ width: `${Math.round(decay * 100)}%`, ['--heal' as string]: heal }}
            />
          </span>
        </div>
      </div>

      <div className="signal-hud__actions">
        <button
          type="button"
          className="signal-hud__btn"
          data-testid="signal-pulse-btn"
          data-ready={ready}
          onClick={(e) => {
            triggerSignalPulse()
            e.currentTarget.blur()
          }}
          onPointerDown={(e) => e.stopPropagation()}
          title={`${PHYSICS_CONTROLS_COPY.pulseLabel} (R)`}
        >
          <i className="signal-hud__fill" style={{ transform: `scaleX(${cooldown})` }} aria-hidden="true" />
          <span className="signal-hud__btn-label">{PHYSICS_CONTROLS_COPY.pulseLabel}</span>
          <kbd>R</kbd>
        </button>
        <button
          type="button"
          className="signal-hud__btn"
          data-testid="signal-spawn-btn"
          onClick={(e) => {
            triggerSignalSpawn()
            e.currentTarget.blur()
          }}
          onPointerDown={(e) => e.stopPropagation()}
          title={`${PHYSICS_CONTROLS_COPY.spawnLabel} (G)`}
        >
          <span className="signal-hud__btn-label">{PHYSICS_CONTROLS_COPY.spawnLabel}</span>
          <span className="signal-hud__count">
            {t.spawnedCount}/{t.spawnCap}
          </span>
          <kbd>G</kbd>
        </button>
        <button
          type="button"
          className="signal-hud__btn"
          data-testid="signal-gravity-btn"
          aria-pressed={t.lowGravity}
          onClick={(e) => {
            triggerSignalGravityToggle()
            e.currentTarget.blur()
          }}
          onPointerDown={(e) => e.stopPropagation()}
          title={`${PHYSICS_CONTROLS_COPY.gravityLabel} (T)`}
        >
          <span className="signal-hud__btn-label">{PHYSICS_CONTROLS_COPY.gravityLabel}</span>
          <kbd>T</kbd>
        </button>
      </div>
    </div>
  )
}
