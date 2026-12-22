import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { useGame } from '../store/gameStore'
import { runtime } from '../store/runtime'
import { audio } from '../systems/audio/audio'
import { mulberry32 } from '../utils/math'
import { FROST_GLASS_CONFIG, UNSENT_DRAFTS, type UnsentDraft } from '../content/afterRain'
import {
  afterRainOverlayUi,
  closeAfterRainOverlay,
} from './afterRainOverlayState'
import '../styles/afterRain.css'

const BLOCKER = 'afterRainOverlay' as const

/** Freeze world input + queued HUD toasts while an overlay is open. */
function useOverlayHold() {
  useEffect(() => {
    runtime.holdControl(BLOCKER, true)
    useGame.getState().setHudBlocker(BLOCKER, true)
    return () => {
      runtime.holdControl(BLOCKER, false)
      useGame.getState().setHudBlocker(BLOCKER, false)
    }
  }, [])
}

/* ── Unsent draft ──────────────────────────────────────────────────────── */

function DraftModal({
  draft,
  onRelease,
}: {
  draft: UnsentDraft
  onRelease: (id: UnsentDraft['id']) => void
}) {
  useOverlayHold()
  const foldRef = useRef<HTMLButtonElement>(null)
  const releaseRef = useRef(onRelease)
  releaseRef.current = onRelease
  const doneRef = useRef(false)

  const fold = useCallback(() => {
    if (doneRef.current) return
    doneRef.current = true
    audio.cue('journal')
    audio.cue('reveal')
    const cb = releaseRef.current
    closeAfterRainOverlay()
    cb(draft.id)
  }, [draft.id])

  useEffect(() => {
    foldRef.current?.focus()
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        if (!doneRef.current) {
          doneRef.current = true
          audio.cue('uiBack')
          closeAfterRainOverlay()
        }
        return
      }
      if (e.code === 'KeyE' || e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault()
        e.stopImmediatePropagation()
        if (!e.repeat) fold()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [fold])

  return (
    <div className="ar-backdrop" data-kind="draft">
      <div
        className="ar-draft"
        role="dialog"
        aria-modal="true"
        aria-label="Unsent draft"
        data-testid="after-rain-draft-modal"
        data-draft-id={draft.id}
      >
        <p className="ar-draft__number">{draft.numberLabel}</p>
        <p className="ar-draft__crossed">
          <s>{draft.crossedOut}</s>
        </p>
        <div className="ar-draft__lines">
          {draft.lines.map((line, i) => (
            <p key={i}>{line || '\u00a0'}</p>
          ))}
        </div>
        <p className="ar-draft__thought">
          <em>{draft.herThought}</em>
        </p>
        <div className="ar-actions">
          <button
            ref={foldRef}
            type="button"
            className="ar-button ar-button--primary"
            data-testid="fold-draft-btn"
            onClick={fold}
          >
            Fold into a paper lantern (E)
          </button>
        </div>
        <p className="ar-hint">Esc to leave it for now</p>
      </div>
    </div>
  )
}

/* ── Frosted conservatory glass ────────────────────────────────────────── */

const FROST_W = 800
const FROST_H = 500
const BRUSH_R = 40
const TRACE_MS = 1800
const CLEAR_TARGET = 0.55
const HEART_STEPS = 220
const HEART_SCALE = 10.5

const HEART_POINTS: ReadonlyArray<readonly [number, number]> = (() => {
  const raw: Array<[number, number]> = []
  for (let i = 0; i <= HEART_STEPS; i += 1) {
    const t = (i / HEART_STEPS) * Math.PI * 2
    const x = 16 * Math.sin(t) ** 3
    const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)
    raw.push([x, y])
  }
  const ys = raw.map(([, y]) => y)
  const midY = (Math.max(...ys) + Math.min(...ys)) / 2
  return raw.map(
    ([x, y]) =>
      [FROST_W / 2 + x * HEART_SCALE, FROST_H / 2 - (y - midY) * HEART_SCALE] as const,
  )
})()

const HEART_BOX = (() => {
  const xs = HEART_POINTS.map(([x]) => x)
  const ys = HEART_POINTS.map(([, y]) => y)
  const x0 = Math.max(0, Math.floor(Math.min(...xs)))
  const y0 = Math.max(0, Math.floor(Math.min(...ys)))
  return {
    x: x0,
    y: y0,
    w: Math.min(FROST_W, Math.ceil(Math.max(...xs))) - x0,
    h: Math.min(FROST_H, Math.ceil(Math.max(...ys))) - y0,
  }
})()

const HEART_PATH = `M${HEART_POINTS.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}Z`

function getContext(canvas: HTMLCanvasElement | null): CanvasRenderingContext2D | null {
  if (!canvas) return null
  try {
    return canvas.getContext('2d') ?? null
  } catch {
    return null
  }
}

function paintFog(ctx: CanvasRenderingContext2D) {
  try {
    ctx.globalCompositeOperation = 'source-over'
    ctx.clearRect(0, 0, FROST_W, FROST_H)
    const base = ctx.createLinearGradient(0, 0, 0, FROST_H)
    base.addColorStop(0, 'rgba(188, 204, 226, 0.94)')
    base.addColorStop(1, 'rgba(160, 178, 204, 0.96)')
    ctx.fillStyle = base
    ctx.fillRect(0, 0, FROST_W, FROST_H)
    const rand = mulberry32(412)
    for (let i = 0; i < 170; i += 1) {
      const x = rand() * FROST_W
      const y = rand() * FROST_H
      const r = 1.5 + rand() * 6
      const g = ctx.createRadialGradient(x, y, 0, x, y, r)
      g.addColorStop(0, 'rgba(255, 255, 255, 0.42)')
      g.addColorStop(1, 'rgba(255, 255, 255, 0)')
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.arc(x, y, r, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.strokeStyle = 'rgba(235, 244, 255, 0.22)'
    ctx.lineWidth = 1.4
    for (let i = 0; i < 26; i += 1) {
      const x = rand() * FROST_W
      const y = rand() * FROST_H * 0.7
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(x + (rand() - 0.5) * 4, y + 30 + rand() * 90)
      ctx.stroke()
    }
  } catch {
    /* headless canvas: the fog is decoration only */
  }
}

function dab(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r)
  g.addColorStop(0, 'rgba(0, 0, 0, 1)')
  g.addColorStop(0.6, 'rgba(0, 0, 0, 0.85)')
  g.addColorStop(1, 'rgba(0, 0, 0, 0)')
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fill()
}

function wipeSegment(
  ctx: CanvasRenderingContext2D,
  from: readonly [number, number],
  to: readonly [number, number],
) {
  try {
    ctx.globalCompositeOperation = 'destination-out'
    const dx = to[0] - from[0]
    const dy = to[1] - from[1]
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / (BRUSH_R * 0.35)))
    for (let i = 0; i <= steps; i += 1) {
      const k = i / steps
      dab(ctx, from[0] + dx * k, from[1] + dy * k, BRUSH_R)
    }
  } catch {
    /* ignore */
  }
}

function measureCleared(ctx: CanvasRenderingContext2D): number {
  try {
    const { x, y, w, h } = HEART_BOX
    const data = ctx.getImageData(x, y, w, h).data
    let clear = 0
    let total = 0
    const stride = 6
    for (let py = 0; py < h; py += stride) {
      for (let px = 0; px < w; px += stride) {
        total += 1
        if (data[(py * w + px) * 4 + 3] < 48) clear += 1
      }
    }
    return total ? clear / total : 0
  } catch {
    return 0
  }
}

function FrostGlassModal({ onComplete }: { onComplete: () => void }) {
  useOverlayHold()
  const reduceMotion = useGame((s) => s.settings.reduceMotion)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null)
  const traceBtnRef = useRef<HTMLButtonElement>(null)
  const finishBtnRef = useRef<HTMLButtonElement>(null)
  const completeRef = useRef(onComplete)
  completeRef.current = onComplete
  const reduceRef = useRef(reduceMotion)
  reduceRef.current = reduceMotion

  const [revealed, setRevealed] = useState(false)
  const revealedRef = useRef(false)
  const closedRef = useRef(false)
  const progressRef = useRef(0)
  const tracedIndexRef = useRef(0)
  const heldRef = useRef<Set<string>>(new Set())
  const blockFinishRef = useRef(false)
  const rafRef = useRef<number | null>(null)
  const lastTickRef = useRef(0)
  const drawingRef = useRef(false)
  const lastPointRef = useRef<readonly [number, number] | null>(null)
  const lastMeasureRef = useRef(0)

  const reveal = useCallback(() => {
    if (revealedRef.current) return
    revealedRef.current = true
    blockFinishRef.current = heldRef.current.size > 0
    audio.cue('constellation')
    setRevealed(true)
  }, [])

  const advanceTrace = useCallback(
    (target: number) => {
      const clamped = Math.min(1, Math.max(progressRef.current, target))
      progressRef.current = clamped
      const ctx = ctxRef.current
      const endIndex = Math.floor(clamped * HEART_STEPS)
      if (ctx) {
        let i = tracedIndexRef.current
        while (i < endIndex) {
          wipeSegment(ctx, HEART_POINTS[i], HEART_POINTS[i + 1])
          i += 1
        }
        tracedIndexRef.current = i
        if (clamped >= 1) {
          try {
            ctx.globalCompositeOperation = 'destination-out'
            ctx.fillStyle = '#000'
            ctx.shadowColor = '#000'
            ctx.shadowBlur = 36
            ctx.fill(new Path2D(HEART_PATH))
            ctx.shadowBlur = 0
          } catch {
            /* Path2D missing: the CSS fade below still clears the glass */
          }
        }
      }
      if (clamped >= 1) reveal()
    },
    [reveal],
  )

  const stopHold = useCallback(() => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    rafRef.current = null
  }, [])

  const startHold = useCallback(() => {
    if (revealedRef.current) return
    if (reduceRef.current) {
      advanceTrace(1)
      return
    }
    if (rafRef.current !== null) return
    lastTickRef.current = performance.now()
    const tick = (now: number) => {
      const dt = Math.min(64, now - lastTickRef.current)
      lastTickRef.current = now
      advanceTrace(progressRef.current + dt / TRACE_MS)
      if (heldRef.current.size > 0 && !revealedRef.current) {
        rafRef.current = requestAnimationFrame(tick)
      } else {
        rafRef.current = null
      }
    }
    rafRef.current = requestAnimationFrame(tick)
  }, [advanceTrace])

  const finish = useCallback(() => {
    if (closedRef.current || !revealedRef.current) return
    closedRef.current = true
    audio.cue('uiConfirm')
    const cb = completeRef.current
    closeAfterRainOverlay()
    cb()
  }, [])

  const leave = useCallback(() => {
    if (closedRef.current) return
    closedRef.current = true
    audio.cue('uiBack')
    closeAfterRainOverlay()
  }, [])

  // Paint the condensation once.
  useEffect(() => {
    const ctx = getContext(canvasRef.current)
    ctxRef.current = ctx
    if (ctx) paintFog(ctx)
    traceBtnRef.current?.focus()
    return () => {
      stopHold()
    }
  }, [stopHold])

  useEffect(() => {
    if (revealed) finishBtnRef.current?.focus()
  }, [revealed])

  useEffect(() => {
    const held = heldRef.current
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        leave()
        return
      }
      if (e.code !== 'KeyE' && e.code !== 'Space') return
      e.preventDefault()
      e.stopImmediatePropagation()
      if (revealedRef.current) {
        if (!e.repeat && !blockFinishRef.current) finish()
        return
      }
      held.add(e.code)
      startHold()
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== 'KeyE' && e.code !== 'Space') return
      held.delete(e.code)
      if (held.size === 0) blockFinishRef.current = false
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      held.clear()
    }
  }, [finish, leave, startHold])

  const toLocal = (e: ReactPointerEvent<HTMLCanvasElement>): readonly [number, number] => {
    const rect = e.currentTarget.getBoundingClientRect()
    const w = rect.width || FROST_W
    const h = rect.height || FROST_H
    return [((e.clientX - rect.left) / w) * FROST_W, ((e.clientY - rect.top) / h) * FROST_H]
  }

  const checkClear = (force = false) => {
    const ctx = ctxRef.current
    if (!ctx || revealedRef.current) return
    const now = performance.now()
    if (!force && now - lastMeasureRef.current < 120) return
    lastMeasureRef.current = now
    if (measureCleared(ctx) >= CLEAR_TARGET) reveal()
  }

  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (revealedRef.current) return
    drawingRef.current = true
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      /* synthetic events */
    }
    const p = toLocal(e)
    lastPointRef.current = p
    const ctx = ctxRef.current
    if (ctx) wipeSegment(ctx, p, p)
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || revealedRef.current) return
    const p = toLocal(e)
    const ctx = ctxRef.current
    if (ctx && lastPointRef.current) wipeSegment(ctx, lastPointRef.current, p)
    lastPointRef.current = p
    checkClear()
  }

  const onPointerUp = () => {
    if (!drawingRef.current) return
    drawingRef.current = false
    lastPointRef.current = null
    checkClear(true)
  }

  const bokeh = useMemo(() => {
    const rand = mulberry32(77)
    return Array.from({ length: 16 }, (_, i) => ({
      key: i,
      left: `${(rand() * 100).toFixed(1)}%`,
      top: `${(rand() * 100).toFixed(1)}%`,
      size: `${(5 + rand() * 11).toFixed(1)}%`,
      delay: `${(rand() * -9).toFixed(1)}s`,
      warm: rand() > 0.28,
    }))
  }, [])

  return (
    <div className="ar-backdrop" data-kind="frost">
      <div
        className="ar-frost"
        role="dialog"
        aria-modal="true"
        aria-label="Frosted conservatory glass"
        data-testid="after-rain-frost-modal"
        data-revealed={revealed ? 'true' : 'false'}
        data-reduce-motion={reduceMotion ? 'true' : undefined}
      >
        <div className="ar-frost__stage">
          <div className="ar-frost__room" aria-hidden="true">
            <div className="ar-frost__dawn" />
            {bokeh.map((b) => (
              <span
                key={b.key}
                className={b.warm ? 'ar-bokeh ar-bokeh--warm' : 'ar-bokeh ar-bokeh--rose'}
                style={{
                  left: b.left,
                  top: b.top,
                  width: b.size,
                  aspectRatio: '1 / 1',
                  animationDelay: b.delay,
                }}
              />
            ))}
          </div>

          <svg
            className="ar-frost__heart"
            viewBox={`0 0 ${FROST_W} ${FROST_H}`}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <path d={HEART_PATH} />
          </svg>
          <div className="ar-frost__script" aria-hidden={revealed ? undefined : 'true'}>
            <p className="ar-frost__script-a">we were here</p>
            <p className="ar-frost__script-b">lunch by the pond? · follow the porch light</p>
          </div>

          <canvas
            ref={canvasRef}
            className="ar-frost__fog"
            width={FROST_W}
            height={FROST_H}
            data-testid="frost-canvas"
            data-cleared={revealed ? 'true' : 'false'}
            aria-hidden="true"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          />
        </div>

        <div className="ar-frost__caption" aria-live="polite">
          {revealed ? (
            <>
              <p className="ar-frost__whisper" data-testid="frost-whisper">
                {FROST_GLASS_CONFIG.revealedWhisper}
              </p>
              <p className="ar-frost__sketch">{FROST_GLASS_CONFIG.revealedSketchTitle}</p>
            </>
          ) : (
            <p className="ar-frost__prompt">{FROST_GLASS_CONFIG.promptHint}</p>
          )}
        </div>

        <div className="ar-actions">
          {revealed ? (
            <button
              ref={finishBtnRef}
              type="button"
              className="ar-button ar-button--primary"
              data-testid="finish-frost-btn"
              onClick={finish}
            >
              Step back (E)
            </button>
          ) : (
            <button
              ref={traceBtnRef}
              type="button"
              className="ar-button"
              data-testid="trace-frost-btn"
              onClick={() => advanceTrace(1)}
            >
              Trace heart in the frost (Hold E)
            </button>
          )}
        </div>
        <p className="ar-hint">Drag to wipe the glass · Esc to leave it fogged</p>
      </div>
    </div>
  )
}

/* ── Root ──────────────────────────────────────────────────────────────── */

export function AfterRainOverlays() {
  const overlay = useSyncExternalStore(
    afterRainOverlayUi.subscribe,
    afterRainOverlayUi.getSnapshot,
    afterRainOverlayUi.getSnapshot,
  )

  if (overlay.kind === 'draft') {
    const draft = UNSENT_DRAFTS.find((d) => d.id === overlay.draftId)
    if (!draft) return null
    return <DraftModal key={draft.id} draft={draft} onRelease={overlay.onRelease} />
  }
  if (overlay.kind === 'frost') {
    return <FrostGlassModal onComplete={overlay.onComplete} />
  }
  return null
}
