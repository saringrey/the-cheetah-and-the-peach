import { type CSSProperties, type HTMLAttributes, useEffect, useMemo, useRef, useState } from 'react'
import { useGame } from '../store/gameStore'
import type { Settings as SettingsType, QualityPreset } from '../types'
import { audio } from '../systems/audio/audio'

const handledBurstEvents = new WeakSet<object>()

function isMotionReduced(): boolean {
  if (useGame.getState().settings.reduceMotion) return true
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  }
  return false
}

function getBurstLayer(): HTMLElement | null {
  if (typeof document === 'undefined' || !document.body) return null
  let layer = document.querySelector<HTMLElement>('.snow-burst-layer')
  if (!layer) {
    layer = document.createElement('div')
    layer.className = 'snow-burst-layer'
    layer.setAttribute('aria-hidden', 'true')
    document.body.appendChild(layer)
  }
  return layer
}

function spawnSnowBurst(x: number, y: number) {
  const layer = getBurstLayer()
  if (!layer) return

  const reduceMotion = isMotionReduced()
  const burst = document.createElement('div')
  burst.className = 'snow-burst'
  burst.style.left = `${x}px`
  burst.style.top = `${y}px`

  const ring = document.createElement('span')
  ring.className = 'snow-burst__ring'
  burst.appendChild(ring)

  const puff = document.createElement('span')
  puff.className = 'snow-burst__puff'
  burst.appendChild(puff)

  if (!reduceMotion) {
    const count = 12
    for (let i = 0; i < count; i++) {
      const p = document.createElement('span')
      p.className =
        i % 2 === 0 ? 'snow-burst__particle snow-burst__particle--flake' : 'snow-burst__particle'
      const angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.34
      const dist = 18 + Math.random() * 32
      const bx = Math.cos(angle) * dist
      const by = Math.sin(angle) * dist + 5
      p.style.setProperty('--bx', `${bx.toFixed(1)}px`)
      p.style.setProperty('--by', `${by.toFixed(1)}px`)
      p.style.setProperty('--rot', `${Math.round((Math.random() - 0.5) * 260)}deg`)
      p.style.setProperty('--s', (0.75 + Math.random() * 0.65).toFixed(2))
      burst.appendChild(p)
    }
  }

  layer.appendChild(burst)
  window.setTimeout(() => burst.remove(), reduceMotion ? 220 : 620)
}

function burstFromElement(el: HTMLElement | null | undefined) {
  if (!el) return
  const rect = el.getBoundingClientRect()
  if (rect.width <= 0 && rect.height <= 0) return
  spawnSnowBurst(rect.left + rect.width / 2, rect.top + rect.height / 2)
}

/**
 * Shared container that spawns a snow-puff & snowflake particle ripple whenever
 * any menu button, tab, dialogue card, or keyboard-triggered item fires inside it.
 */
export function WinterBurstSurface({
  children,
  onClickCapture,
  ...props
}: HTMLAttributes<HTMLDivElement> & { [key: `data-${string}`]: unknown }) {
  useEffect(() => {
    const onBurstEvent = (event: Event) => {
      if (handledBurstEvents.has(event)) return
      handledBurstEvents.add(event)
      const detail = (event as CustomEvent<{ x?: number; y?: number; el?: HTMLElement | null } | undefined>).detail
      if (!detail) return
      if (typeof detail.x === 'number' && typeof detail.y === 'number') {
        spawnSnowBurst(detail.x, detail.y)
      } else if (detail.el) {
        burstFromElement(detail.el)
      }
    }
    window.addEventListener('cheetah:snow-burst', onBurstEvent)
    return () => window.removeEventListener('cheetah:snow-burst', onBurstEvent)
  }, [])

  return (
    <div
      {...props}
      onClickCapture={(e) => {
        const native = e.nativeEvent
        if (!handledBurstEvents.has(native)) {
          const trigger = (e.target as HTMLElement | null)?.closest<HTMLElement>(
            'button, .dialogue, .hud__photo-viewer',
          )
          if (trigger && !trigger.hasAttribute('disabled')) {
            handledBurstEvents.add(native)
            if (e.clientX !== 0 || e.clientY !== 0) {
              spawnSnowBurst(e.clientX, e.clientY)
            } else {
              burstFromElement(trigger)
            }
          }
        }
        onClickCapture?.(e)
      }}
    >
      {children}
    </div>
  )
}

function useReducedPreference(override?: boolean) {
  const storeReduced = useGame((s) => s.settings.reduceMotion)
  const [sysReduced, setSysReduced] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  )

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => setSysReduced(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  return override ?? (storeReduced || sysReduced)
}

/** Pre-render monochrome snow sprites once so each frame avoids gradient allocations. */
function makeFlakeSprite(inner: string, mid: string, outer: string) {
  const size = 32
  const el = document.createElement('canvas')
  el.width = size
  el.height = size
  const c = el.getContext('2d')
  if (c) {
    const r = size / 2
    const g = c.createRadialGradient(r, r, 0, r, r, r)
    g.addColorStop(0, inner)
    g.addColorStop(0.48, mid)
    g.addColorStop(1, outer)
    c.fillStyle = g
    c.fillRect(0, 0, size, size)
  }
  return el
}

export function WinterSnowfall({
  reduced: reducedProp,
  density = 'full',
}: {
  reduced?: boolean
  density?: 'full' | 'subtle' | 'ambient'
}) {
  const reduced = useReducedPreference(reducedProp)
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const snowWhite = makeFlakeSprite(
      'rgba(255, 255, 255, 1)',
      'rgba(240, 245, 250, 0.56)',
      'rgba(240, 245, 250, 0)',
    )
    const frostSilver = makeFlakeSprite(
      'rgba(232, 238, 244, 0.92)',
      'rgba(196, 207, 217, 0.44)',
      'rgba(196, 207, 217, 0)',
    )

    let width = window.innerWidth
    let height = window.innerHeight
    let dpr = Math.min(window.devicePixelRatio || 1, 2)

    const syncSize = () => {
      width = window.innerWidth
      height = window.innerHeight
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    syncSize()

    const baseCount =
      density === 'full'
        ? width < 640
          ? 96
          : 168
        : density === 'subtle'
          ? width < 640
            ? 44
            : 76
          : width < 640
            ? 24
            : 40

    const alphaScale = density === 'full' ? 1 : density === 'subtle' ? 0.78 : 0.55

    const flakes = Array.from({ length: baseCount }, (_, i) => {
      const layer = (i % 12) / 11
      const bigBokeh = i % 19 === 0 && layer > 0.72
      return {
        x: Math.random() * width,
        y: Math.random() * height,
        r: bigBokeh ? 5.6 + Math.random() * 2.4 : 1.0 + layer * 3.2 + (i % 8 === 0 ? 1.1 : 0),
        vy: ((bigBokeh ? 42 : 20) + layer * 50 + Math.random() * 14) * (density === 'full' ? 1 : 0.72),
        vx: -8 - layer * 20 + (Math.random() - 0.5) * 12,
        swayAmp: 9 + layer * 22,
        swayFreq: 0.48 + Math.random() * 0.85,
        phase: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * 0.95,
        angle: Math.random() * Math.PI * 2,
        alpha: (bigBokeh ? 0.24 + Math.random() * 0.14 : 0.22 + layer * 0.6) * alphaScale,
        crystal: !bigBokeh && i % 7 === 0 && layer > 0.42,
        silverTint: i % 3 === 0,
      }
    })

    const drawCrystal = (x: number, y: number, r: number, angle: number, alpha: number) => {
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(angle)
      ctx.strokeStyle = `rgba(245, 250, 255, ${alpha})`
      ctx.lineWidth = Math.max(0.85, r * 0.2)
      ctx.lineCap = 'round'
      for (let b = 0; b < 3; b++) {
        const a = (b * Math.PI) / 3
        const dx = Math.cos(a) * r
        const dy = Math.sin(a) * r
        ctx.beginPath()
        ctx.moveTo(-dx, -dy)
        ctx.lineTo(dx, dy)
        ctx.stroke()
        for (const s of [-1, 1]) {
          const bx = dx * 0.56 * s
          const by = dy * 0.56 * s
          const barb = r * 0.34
          for (const side of [-0.55, 0.55]) {
            ctx.beginPath()
            ctx.moveTo(bx, by)
            ctx.lineTo(
              bx + Math.cos(a + side) * barb * s,
              by + Math.sin(a + side) * barb * s,
            )
            ctx.stroke()
          }
        }
      }
      ctx.restore()
    }

    let raf = 0
    let last = performance.now()

    const render = (now: number) => {
      if (!reduced) raf = requestAnimationFrame(render)
      if (document.hidden) {
        last = now
        return
      }
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000))
      last = now
      const t = now * 0.001

      ctx.clearRect(0, 0, width, height)
      const gust = Math.sin(t * 0.34) * 14 + Math.sin(t * 0.88) * 6

      for (const f of flakes) {
        if (!reduced) {
          f.y += f.vy * dt
          f.x += (f.vx + gust * 0.45 + Math.sin(t * f.swayFreq + f.phase) * f.swayAmp) * dt
          f.angle += f.spin * dt
          if (f.y > height + 16) {
            f.y = -14
            f.x = Math.random() * (width + 90) - 45
          }
          if (f.x < -28) f.x = width + 24
          else if (f.x > width + 28) f.x = -24
        }

        const twinkle = reduced ? 1 : 0.84 + 0.16 * Math.sin(t * 2.4 + f.phase)
        const a = f.alpha * twinkle
        if (f.crystal) {
          drawCrystal(f.x, f.y, f.r * 1.28, f.angle, a * 0.9)
        } else {
          ctx.globalAlpha = a
          const sprite = f.silverTint ? frostSilver : snowWhite
          const d = f.r * 2
          ctx.drawImage(sprite, f.x - f.r, f.y - f.r, d, d)
        }
      }
      ctx.globalAlpha = 1
    }

    const onResize = () => {
      syncSize()
      if (reduced) render(performance.now())
    }
    window.addEventListener('resize', onResize)

    render(performance.now())
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', onResize)
    }
  }, [reduced, density])

  return <canvas ref={ref} className="title-snow-canvas" aria-hidden="true" />
}

const ICICLE_COUNTS: Record<'panel' | 'card' | 'prompt', number> = {
  panel: 18,
  card: 14,
  prompt: 9,
}

export function IcicleFringe({ variant = 'panel' }: { variant?: 'panel' | 'card' | 'prompt' }) {
  const icicles = useMemo(() => {
    const count = ICICLE_COUNTS[variant]
    const minH = variant === 'prompt' ? 6 : variant === 'card' ? 9 : 10
    const spanH = variant === 'prompt' ? 6 : variant === 'card' ? 11 : 13
    const baseW = variant === 'prompt' ? 5 : 7
    return Array.from({ length: count }, (_, i) => {
      const t = count === 1 ? 0.5 : i / (count - 1)
      const left = 5 + t * 90 + Math.sin(i * 2.7) * 1.4
      const wave = 0.5 + 0.5 * Math.sin(i * 1.93 + 0.6)
      const h = Math.round(minH + wave * spanH)
      const w = Math.round(baseW + (wave > 0.65 ? 2 : 0))
      const drip = variant !== 'prompt' && i % 4 === 1
      return { left, h, w, drip, i }
    })
  }, [variant])

  return (
    <div className={`winter-icicles winter-icicles--${variant}`} aria-hidden="true">
      <span className="winter-icicles__ridge" />
      {icicles.map((ic) => (
        <span
          key={ic.i}
          className="winter-icicle"
          style={
            {
              left: `${ic.left.toFixed(1)}%`,
              width: `${ic.w}px`,
              height: `${ic.h}px`,
              '--icicle-i': ic.i,
            } as CSSProperties
          }
        >
          <svg
            className="winter-icicle__svg"
            viewBox="0 0 12 24"
            preserveAspectRatio="none"
            fill="none"
          >
            <polygon points="0,0 12,0 6.5,24 5.5,24" fill="rgba(218, 228, 238, 0.72)" />
            <polygon points="1,0 6,0 5.8,24" fill="rgba(255, 255, 255, 0.94)" />
          </svg>
          {ic.drip ? <span className="winter-icicle__drip" /> : null}
        </span>
      ))}
    </div>
  )
}

const MOTE_SLOTS: Array<{ left: string; top: string }> = [
  { left: '4%', top: '12%' },
  { left: '94%', top: '18%' },
  { left: '8%', top: '86%' },
  { left: '92%', top: '84%' },
  { left: '26%', top: '4%' },
  { left: '74%', top: '6%' },
]

export function WinterPanelMotes({ count = 6 }: { count?: number }) {
  return (
    <div className="winter-motes" aria-hidden="true">
      {MOTE_SLOTS.slice(0, count).map((pos, i) => (
        <span
          key={i}
          className="winter-mote"
          style={{ ...pos, '--mote-i': i } as CSSProperties}
        />
      ))}
    </div>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="setting">
      <span className="setting__label">{label}</span>
      <div className="setting__control">{children}</div>
    </div>
  )
}

function Segmented<T extends string | number | boolean>({
  value,
  options,
  onChange,
}: {
  value: T
  options: { label: string; value: T }[]
  onChange: (v: T) => void
}) {
  return (
    <div className="seg">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          data-on={o.value === value}
          onClick={() => {
            audio.cue('ui')
            onChange(o.value)
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

function Slider({
  value,
  min = 0,
  max = 1,
  step = 0.05,
  format,
  onChange,
}: {
  value: number
  min?: number
  max?: number
  step?: number
  format?: (v: number) => string
  onChange: (v: number) => void
}) {
  return (
    <>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
      />
      <span className="setting__value">{format ? format(value) : `${Math.round(value * 100)}%`}</span>
    </>
  )
}

const ON_OFF = [
  { label: 'On', value: true },
  { label: 'Off', value: false },
]

/**
 * A collapsed group of rows.
 *
 * The panel had grown to nineteen rows in four groups and needed scrolling to
 * reach the accessibility settings — which is exactly backwards, since those are
 * the ones somebody actively looks for. The graphics detail knobs (resolution,
 * shadows, foliage, particles) are all already driven by the Quality preset, so
 * they belong behind a fold: available to anyone chasing frames, out of the way
 * of everyone else.
 */
function Fold({ label, children }: { label: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <div className={`settings-fold${open ? ' is-open' : ''}`}>
      <button
        type="button"
        className="settings-fold__toggle"
        aria-expanded={open}
        onClick={() => {
          audio.cue('ui')
          setOpen((v) => !v)
        }}
      >
        <span>{label}</span>
        <span className="settings-fold__chevron" aria-hidden="true">
          {open ? '−' : '+'}
        </span>
      </button>
      {open ? <div className="settings-fold__body">{children}</div> : null}
    </div>
  )
}

export function SettingsPanel() {
  const settings = useGame((s) => s.settings)
  const update = useGame((s) => s.updateSettings)
  const reset = useGame((s) => s.resetSettings)

  const set = <K extends keyof SettingsType>(key: K) => (v: SettingsType[K]) =>
    update({ [key]: v } as Partial<SettingsType>)

  return (
    <div className="modal__scroll">
      <div className="settings-group">
        <div className="settings-group__label">Picture</div>
        <Row label="Quality">
          <Segmented<QualityPreset>
            value={settings.quality}
            options={[
              { label: 'Auto', value: 'auto' },
              { label: 'Low', value: 'low' },
              { label: 'Medium', value: 'medium' },
              { label: 'High', value: 'high' },
            ]}
            onChange={set('quality')}
          />
        </Row>
        <Row label="Bloom">
          <Segmented value={settings.bloom} options={ON_OFF} onChange={set('bloom')} />
        </Row>
        <Row label="Fullscreen">
          <Segmented
            value={typeof document !== 'undefined' && !!document.fullscreenElement}
            options={ON_OFF}
            onChange={(v) => {
              if (v) document.documentElement.requestFullscreen?.().catch(() => {})
              else document.exitFullscreen?.().catch(() => {})
            }}
          />
        </Row>
        <Fold label="Fine tuning">
          <Row label="Resolution scale">
            <Slider value={settings.resolutionScale} min={0.6} max={1} step={0.05} onChange={set('resolutionScale')} />
          </Row>
          <Row label="Shadows">
            <Segmented
              value={settings.shadows}
              options={[
                { label: 'Off', value: 'off' as const },
                { label: 'Low', value: 'low' as const },
                { label: 'High', value: 'high' as const },
              ]}
              onChange={set('shadows')}
            />
          </Row>
          <Row label="Foliage density">
            <Slider value={settings.foliageDensity} min={0.3} max={1} step={0.1} onChange={set('foliageDensity')} />
          </Row>
          <Row label="Particle density">
            <Slider value={settings.particleDensity} min={0} max={1} step={0.1} onChange={set('particleDensity')} />
          </Row>
        </Fold>
      </div>

      <div className="settings-group">
        <div className="settings-group__label">Sound</div>
        <Row label="Master">
          <Slider value={settings.masterVolume} onChange={set('masterVolume')} />
        </Row>
        <Fold label="Balance">
          <Row label="Music">
            <Slider value={settings.musicVolume} onChange={set('musicVolume')} />
          </Row>
          <Row label="Ambience">
            <Slider value={settings.ambienceVolume} onChange={set('ambienceVolume')} />
          </Row>
          <Row label="Sound effects">
            <Slider value={settings.sfxVolume} onChange={set('sfxVolume')} />
          </Row>
        </Fold>
      </div>

      <div className="settings-group">
        <div className="settings-group__label">Playing</div>
        <Row label="Look sensitivity">
          <Slider
            value={settings.mouseSensitivity}
            min={0.3}
            max={2.5}
            step={0.1}
            format={(v) => `${v.toFixed(1)}×`}
            onChange={set('mouseSensitivity')}
          />
        </Row>
        <Row label="Invert vertical look">
          <Segmented value={settings.invertY} options={ON_OFF} onChange={set('invertY')} />
        </Row>
        <Row label="Interact">
          <Segmented
            value={settings.holdToInteract}
            options={[
              { label: 'Press', value: false },
              { label: 'Hold', value: true },
            ]}
            onChange={set('holdToInteract')}
          />
        </Row>
        <Row label="Compass">
          <Segmented value={settings.showCompass} options={ON_OFF} onChange={set('showCompass')} />
        </Row>
      </div>

      {/* Comfort, not "Accessibility": the two motion toggles used to sit in
          different groups purely because one is a camera setting and one is a
          world setting, which is a distinction nobody looking for "make it move
          less" cares about. They belong next to each other. */}
      <div className="settings-group">
        <div className="settings-group__label">Comfort</div>
        <Row label="Text size">
          <Slider
            value={settings.textScale}
            min={0.85}
            max={1.6}
            step={0.05}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={set('textScale')}
          />
        </Row>
        <Row label="Reduce camera motion">
          <Segmented value={settings.reduceCameraMotion} options={ON_OFF} onChange={set('reduceCameraMotion')} />
        </Row>
        <Row label="Reduce world motion">
          <Segmented value={settings.reduceMotion} options={ON_OFF} onChange={set('reduceMotion')} />
        </Row>
        <Row label="High-contrast prompts">
          <Segmented value={settings.highContrastPrompts} options={ON_OFF} onChange={set('highContrastPrompts')} />
        </Row>
      </div>

      <button
        type="button"
        className="menu-item"
        style={{ marginTop: '0.5rem' }}
        onClick={() => {
          audio.cue('uiBack')
          reset()
        }}
      >
        <span>Restore defaults</span>
        <span className="menu-item__icon">↺</span>
      </button>
    </div>
  )
}
