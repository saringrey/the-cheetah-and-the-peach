import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useGame, type ChapterCard, type ToastState, type WhisperState } from '../store/gameStore'
import { runtime } from '../store/runtime'
import type { DialogueLine } from '../content/dialogue'
import { PROMPTS } from '../content/gameContent'
import { frameInput } from '../game/input/frame'
import { audio } from '../systems/audio/audio'
import { mulberry32 } from '../utils/math'
import { Compass } from './Compass'
import {
  IcicleFringe,
  WinterBurstSurface,
  WinterPanelMotes,
  WinterSnowfall,
} from './Settings'

type HandsStep = 'slice' | 'butter' | 'sugar'

interface HandsHudPayload {
  step: HandsStep | null
  hint?: string
  left?: number
  right?: number
}

interface InspectPhotoPayload {
  src: string | null
  caption?: string
}

interface RunCompletePayload {
  active: boolean
}

const HANDS_STEP_LABELS: Record<HandsStep, string> = {
  slice: 'Slice the bread',
  butter: 'Spread butter',
  sugar: 'Cinnamon sugar',
}

const SHIMMER_ANCHORS = [
  'my little light',
  'angel',
  'fascinating',
  'magical',
  'just how you are',
  'always right behind you',
  'kiss at lunch',
  'imperfections',
  'cheetah',
  'peach',
  'mari',
] as const

function isSpecialShimmerLine(line: DialogueLine): boolean {
  if (line.shimmer === true) return true
  const lower = line.text.toLowerCase()
  return SHIMMER_ANCHORS.some((anchor) => lower.includes(anchor))
}

const STORY_EXIT_MS = 280
const TOAST_EXIT_MS = 260

interface ExitableItem {
  id: string
  naturalMs: number | null
}

type VisibleStory =
  | { id: string; kind: 'chapterCard'; card: ChapterCard; naturalMs: number }
  | { id: string; kind: 'narration'; text: string; naturalMs: null }
  | { id: string; kind: 'whisper'; whisper: WhisperState; naturalMs: number }

interface VisibleToast {
  id: string
  toast: ToastState
  naturalMs: number
}

function useSoftExit<T extends ExitableItem>(
  current: T | null,
  blocked: boolean,
  exitMs: number,
): { rendered: T | null; exiting: boolean } {
  const [held, setHeld] = useState<{ item: T; shownAt: number } | null>(null)

  useEffect(() => {
    if (blocked) {
      setHeld(null)
      return
    }
    if (current) {
      setHeld((prev) =>
        prev && prev.item.id === current.id ? prev : { item: current, shownAt: Date.now() },
      )
      return
    }
    if (!held) return
    const elapsed = Date.now() - held.shownAt
    if (held.item.naturalMs !== null && elapsed >= held.item.naturalMs - 150) {
      setHeld(null)
      return
    }
    const timer = setTimeout(() => setHeld(null), exitMs)
    return () => clearTimeout(timer)
  }, [current, blocked, exitMs, held])

  if (blocked) return { rendered: null, exiting: false }
  if (current) return { rendered: current, exiting: false }
  if (!held) return { rendered: null, exiting: false }
  const elapsed = Date.now() - held.shownAt
  if (held.item.naturalMs !== null && elapsed >= held.item.naturalMs - 150) {
    return { rendered: null, exiting: false }
  }
  return { rendered: held.item, exiting: true }
}

function normalizeSliceProgress(v?: number): number {
  if (v == null || Number.isNaN(v)) return 0
  const unit = v > 1 ? v / 100 : v
  return Math.max(0, Math.min(1, unit))
}

// Murmurs surface somewhere different every time — stray thoughts don't queue
// up in one corner of the mind. Seeded by the whisper's key so a given murmur
// holds still for its whole lifetime instead of re-rolling on re-render.
// Bounded vertically to stay strictly between the top strip/toast and bottom prompt.
function murmurPosition(key: number) {
  const rand = mulberry32(key * 7919 + 17)
  return {
    left: `${(6 + rand() * 38).toFixed(1)}%`,
    bottom: `${(30 + rand() * 22).toFixed(1)}%`,
  }
}

/**
 * The whole gameplay HUD.
 *
 * Monochrome winter snow glass, frosted icicle fringes, and frozen event
 * contracts for hands-view toast prep, drawing inspection, hilltop nervousness,
 * and run completion. Enforces strict non-overlap between modals, story labels,
 * prompts, toasts, and corner indicators.
 */
export function Hud() {
  const phase = useGame((s) => s.phase)
  const chapter = useGame((s) => s.save.chapter)
  const prompt = useGame((s) => s.prompt)
  const dialogue = useGame((s) => s.dialogue)
  const dialogueIndex = useGame((s) => s.dialogueIndex)
  const chapterCard = useGame((s) => s.chapterCard)
  const toast = useGame((s) => s.toast)
  const saving = useGame((s) => s.savingIndicator)
  const fade = useGame((s) => s.fade)
  const narration = useGame((s) => s.narration)
  const whisper = useGame((s) => s.whisper)
  const interstitial = useGame((s) => s.interstitial)
  const interstitialMessage = useGame((s) => s.interstitialMessage)
  const endingActive = useGame((s) => s.endingActive)
  const cinematic = useGame((s) => s.cinematic)
  const skippable = useGame((s) => s.cinematicSkippable)
  const advanceDialogue = useGame((s) => s.advanceDialogue)
  const setHudBlocker = useGame((s) => s.setHudBlocker)
  const usingPad = frameInput.usingGamepad

  const [handsHud, setHandsHud] = useState<HandsHudPayload | null>(null)
  const [inspectPhoto, setInspectPhoto] = useState<{ src: string; caption?: string } | null>(null)
  const [nervous, setNervous] = useState(() =>
    typeof document !== 'undefined' && document.documentElement.dataset.nervous === 'true',
  )
  const [runComplete, setRunComplete] = useState(false)
  const [missionProgressText, setMissionProgressText] = useState<string | null>(null)
  const returnTitleBtnRef = useRef<HTMLButtonElement>(null)
  const narrationSeqRef = useRef(0)
  const lastNarrationRef = useRef<string | null>(null)

  if (narration !== lastNarrationRef.current) {
    lastNarrationRef.current = narration
    if (narration !== null) narrationSeqRef.current += 1
  }

  // Clear transient hands HUD when changing chapters.
  useEffect(() => {
    setHandsHud(null)
  }, [chapter])

  // Poll Liberty Park exploration progress safely outside React's render loop.
  useEffect(() => {
    if ((chapter !== 'stormRoad' && chapter !== 'afterRain' && chapter !== 'signalDecay') || phase !== 'playing') {
      setMissionProgressText(null)
      return
    }
    const syncMission = () => {
      const next = runtime.missionProgressText ?? null
      setMissionProgressText((prev) => (prev === next ? prev : next))
    }
    syncMission()
    const id = window.setInterval(syncMission, 250)
    return () => window.clearInterval(id)
  }, [chapter, phase])

  // Contract A: Hands-View Toast HUD listener.
  useEffect(() => {
    const onHandsHud = (event: Event) => {
      const detail = (event as CustomEvent<HandsHudPayload | undefined>).detail
      if (!detail || !detail.step) {
        setHandsHud(null)
        return
      }
      setHandsHud(detail)
    }
    window.addEventListener('cheetah:hands-hud', onHandsHud)
    return () => window.removeEventListener('cheetah:hands-hud', onHandsHud)
  }, [])

  // Contract B: Table Drawing Close-up Viewer listener.
  useEffect(() => {
    const onInspectPhoto = (event: Event) => {
      const detail = (event as CustomEvent<InspectPhotoPayload | undefined>).detail
      if (!detail || !detail.src) {
        setInspectPhoto(null)
        return
      }
      setInspectPhoto({ src: detail.src, caption: detail.caption })
    }
    window.addEventListener('cheetah:inspect-photo', onInspectPhoto)
    return () => window.removeEventListener('cheetah:inspect-photo', onInspectPhoto)
  }, [])

  const closeInspectPhoto = useCallback(() => {
    audio.cue('uiBack')
    setInspectPhoto(null)
  }, [])

  useEffect(() => {
    if (!inspectPhoto) return
    runtime.holdControl('inspectPhoto', true)
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape' || e.code === 'KeyE' || e.code === 'Space' || e.code === 'Enter') {
        e.preventDefault()
        e.stopImmediatePropagation()
        closeInspectPhoto()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      runtime.holdControl('inspectPhoto', false)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [inspectPhoto, closeInspectPhoto])

  // Contract C: Hilltop Nervousness Screen Effect via MutationObserver on data-nervous.
  useEffect(() => {
    if (typeof document === 'undefined') return
    const rootEl = document.documentElement
    const sync = () => setNervous(rootEl.dataset.nervous === 'true')
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(rootEl, { attributes: true, attributeFilter: ['data-nervous'] })
    return () => observer.disconnect()
  }, [])

  // Contract D: Ty Warner Run Complete Overlay listener.
  useEffect(() => {
    const onRunComplete = (event: Event) => {
      const detail = (event as CustomEvent<RunCompletePayload | undefined>).detail
      const next = Boolean(detail?.active)
      setRunComplete((prev) => (prev === next ? prev : next))
    }
    window.addEventListener('cheetah:run-complete', onRunComplete)
    return () => window.removeEventListener('cheetah:run-complete', onRunComplete)
  }, [])

  useEffect(() => {
    if (!runComplete) return
    runtime.holdControl('runComplete', true)
    returnTitleBtnRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      runtime.holdControl('runComplete', false)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [runComplete])

  // Inform the store queue when HUD-local overlays or hands-view are open.
  useEffect(() => {
    setHudBlocker('inspectPhoto', Boolean(inspectPhoto))
    return () => setHudBlocker('inspectPhoto', false)
  }, [inspectPhoto, setHudBlocker])

  useEffect(() => {
    setHudBlocker('runComplete', runComplete)
    return () => setHudBlocker('runComplete', false)
  }, [runComplete, setHudBlocker])

  useEffect(() => {
    setHudBlocker('handsHud', Boolean(handsHud?.step))
    return () => setHudBlocker('handsHud', false)
  }, [handsHud?.step, setHudBlocker])

  const handleReturnToTitle = useCallback(() => {
    audio.cue('uiBack')
    audio.stopAll(1.0)
    if (typeof document !== 'undefined') {
      delete document.documentElement.dataset.nervous
    }
    runtime.holdControl('runComplete', false)
    setRunComplete(false)
    window.dispatchEvent(new CustomEvent('cheetah:run-complete', { detail: { active: false } }))
    useGame.getState().goToTitle()
  }, [])

  const isPlaying = phase === 'playing'
  const showRunComplete = runComplete
  const showInspectPhoto = !showRunComplete && isPlaying && !endingActive ? inspectPhoto : null
  const showInterstitial =
    !showRunComplete && !showInspectPhoto && isPlaying && !endingActive ? interstitial : null
  const line =
    !showRunComplete && !showInspectPhoto && !showInterstitial && isPlaying && !endingActive
      ? (dialogue?.[dialogueIndex] ?? null)
      : null
  const hasModal = Boolean(
    showRunComplete || showInspectPhoto || showInterstitial || line || endingActive || !isPlaying,
  )
  const showHandsHud = !hasModal && handsHud && handsHud.step ? handsHud : null

  const currentStory: VisibleStory | null = useMemo(() => {
    if (hasModal || showHandsHud) return null
    if (chapterCard) {
      return {
        id: `card-${chapterCard.key}`,
        kind: 'chapterCard',
        card: chapterCard,
        naturalMs: 5800,
      }
    }
    if (narration) {
      return {
        id: `narration-${narrationSeqRef.current}`,
        kind: 'narration',
        text: narration,
        naturalMs: null,
      }
    }
    if (whisper) {
      return {
        id: `whisper-${whisper.key}`,
        kind: 'whisper',
        whisper,
        naturalMs: whisper.kind === 'love' ? 7500 : 4200,
      }
    }
    return null
  }, [hasModal, showHandsHud, chapterCard, narration, whisper])

  const currentToast: VisibleToast | null = useMemo(() => {
    if (hasModal || showHandsHud || !toast) return null
    return {
      id: `toast-${toast.key}`,
      toast,
      naturalMs: 4800,
    }
  }, [hasModal, showHandsHud, toast])

  const storyDisplay = useSoftExit(currentStory, hasModal || Boolean(showHandsHud), STORY_EXIT_MS)
  const toastDisplay = useSoftExit(currentToast, hasModal || Boolean(showHandsHud), TOAST_EXIT_MS)

  const showSkipHint = !hasModal && cinematic && skippable
  const showSaveDot = !hasModal && saving && !showSkipHint
  const showPrompt = !hasModal && Boolean(prompt) && storyDisplay.rendered?.kind !== 'chapterCard'

  const interactKey = usingPad ? 'A' : 'E'

  const handsLeftPct = showHandsHud ? Math.round(normalizeSliceProgress(showHandsHud.left) * 100) : 0
  const handsRightPct = showHandsHud ? Math.round(normalizeSliceProgress(showHandsHud.right) * 100) : 0

  return (
    <WinterBurstSurface className="hud" data-chapter={chapter}>
      {nervous && isPlaying ? (
        <div className="hud__nervous" aria-hidden="true">
          <div className="hud__nervous-vignette" />
          <div className="hud__nervous-pulse" />
          <div className="hud__nervous-flutter" />
          <div className="hud__nervous-shimmer" />
        </div>
      ) : null}

      {fade > 0.001 ? <div className="fade" style={{ opacity: fade }} /> : null}

      {showHandsHud && showHandsHud.step ? (
        <div className="hud__hands" role="status" aria-live="polite">
          <IcicleFringe variant="card" />
          <div className="hud__hands-head">
            <span className="hud__hands-step">{HANDS_STEP_LABELS[showHandsHud.step]}</span>
            {showHandsHud.hint ? <span className="hud__hands-hint">{showHandsHud.hint}</span> : null}
          </div>
          <div className="hud__hands-bars">
            <div className="hud__hands-slice">
              <div className="hud__hands-slice-meta">
                <span>Left slice</span>
                <span>{handsLeftPct >= 99 ? '✓' : `${handsLeftPct}%`}</span>
              </div>
              <div className="hud__hands-track">
                <div className="hud__hands-fill" style={{ width: `${handsLeftPct}%` }} />
              </div>
            </div>
            <div className="hud__hands-slice">
              <div className="hud__hands-slice-meta">
                <span>Right slice</span>
                <span>{handsRightPct >= 99 ? '✓' : `${handsRightPct}%`}</span>
              </div>
              <div className="hud__hands-track">
                <div className="hud__hands-fill" style={{ width: `${handsRightPct}%` }} />
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {storyDisplay.rendered?.kind === 'chapterCard' ? (
        <div
          className={`chapter-card${storyDisplay.exiting ? ' hud-exiting' : ''}`}
          key={storyDisplay.rendered.id}
        >
          <div className="chapter-card__crest" aria-hidden="true">
            <span className="chapter-card__line chapter-card__line--left" />
            <span className="chapter-card__star">✦</span>
            <span className="chapter-card__line chapter-card__line--right" />
          </div>
          <h2 className="chapter-card__title">{storyDisplay.rendered.card.title}</h2>
          {storyDisplay.rendered.card.subtitle ? (
            <div className="chapter-card__sub">
              <span className="chapter-card__sub-ornament" aria-hidden="true">✦</span>
              <span>{storyDisplay.rendered.card.subtitle}</span>
              <span className="chapter-card__sub-ornament" aria-hidden="true">✦</span>
            </div>
          ) : null}
          <div className="chapter-card__crest chapter-card__crest--bottom" aria-hidden="true">
            <span className="chapter-card__line chapter-card__line--left" />
            <span className="chapter-card__dot" />
            <span className="chapter-card__line chapter-card__line--right" />
          </div>
        </div>
      ) : null}

      {storyDisplay.rendered?.kind === 'narration' ? (
        <div
          className={`narration${storyDisplay.exiting ? ' hud-exiting' : ''}`}
          key={storyDisplay.rendered.id}
        >
          {storyDisplay.rendered.text}
        </div>
      ) : null}

      {storyDisplay.rendered?.kind === 'whisper' ? (
        <div
          className={`whisper whisper--${storyDisplay.rendered.whisper.kind}${storyDisplay.exiting ? ' hud-exiting' : ''}`}
          key={storyDisplay.rendered.id}
          style={
            storyDisplay.rendered.whisper.kind === 'murmur'
              ? murmurPosition(storyDisplay.rendered.whisper.key)
              : undefined
          }
        >
          {storyDisplay.rendered.whisper.text}
        </div>
      ) : null}

      {showInterstitial ? (
        showInterstitial.includes('LIBERTY PARK. TOTAL FUCKING DARKNESS') ? (
          <div className="interstitial interstitial--darkness" role="status" aria-live="polite">
            <p className="interstitial__darkness-text">{showInterstitial}</p>
          </div>
        ) : (
          <div className="interstitial" role="status" aria-live="polite">
            <div className="sweet-load">
              <p className="interstitial__line sweet-load__text sweet-load--shimmer">
                {interstitialMessage ? interstitialMessage.text : showInterstitial}
              </p>
            </div>
          </div>
        )
      ) : null}

      {line ? (
        <div className="dialogue" onClick={advanceDialogue}>
          <div className="dialogue__core">
            {line.speaker ? <span className="dialogue__speaker">{line.speaker}:</span> : null}
            <p
              className={`dialogue__text${isSpecialShimmerLine(line) ? ' dialogue__text--shimmer' : ''}`}
            >
              {line.text}
            </p>
            <span
              className="dialogue__hint"
              aria-label={
                dialogueIndex + 1 < (dialogue?.length ?? 0)
                  ? `${interactKey} — continue`
                  : `${interactKey} — close`
              }
            >
              [{interactKey}]
            </span>
          </div>
        </div>
      ) : null}

      {showPrompt && prompt ? (
        <div className="prompt">
          <IcicleFringe variant="prompt" />
          <WinterPanelMotes count={3} />
          <span className="prompt__key">
            {prompt.hold > 0 ? (
              <span
                className="prompt__hold"
                style={{ transform: `scaleX(${prompt.hold})` }}
              />
            ) : null}
            <span style={{ position: 'relative' }}>{interactKey}</span>
          </span>
          <span className="prompt__verb">
            {PROMPTS[prompt.verb]}
            {prompt.label ? <span className="prompt__label"> — {prompt.label}</span> : null}
          </span>
        </div>
      ) : null}

      {toastDisplay.rendered ? (
        <div
          className={`toast${toastDisplay.exiting ? ' hud-exiting' : ''}`}
          key={toastDisplay.rendered.id}
        >
          <span>❄</span>
          <span>{toastDisplay.rendered.toast.text}</span>
        </div>
      ) : null}

      {showSaveDot ? (
        <div className="save-dot">
          <span />
          Saved
        </div>
      ) : null}

      {showSkipHint ? <div className="skip-hint">{interactKey} — skip</div> : null}

      {showInspectPhoto ? (
        <div
          className="hud__photo-viewer"
          role="dialog"
          aria-modal="true"
          aria-label={showInspectPhoto.caption ?? 'Inspecting drawing'}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation()
            closeInspectPhoto()
          }}
        >
          <div className="panel hud__photo-card">
            <IcicleFringe variant="panel" />
            <WinterPanelMotes />
            <div className="panel__core hud__photo-core">
              <img
                className="hud__photo-img"
                src={showInspectPhoto.src}
                alt={showInspectPhoto.caption ?? 'Drawing'}
              />
              {showInspectPhoto.caption ? (
                <p className="hud__photo-caption">{showInspectPhoto.caption}</p>
              ) : null}
              <div className="hud__photo-footer">
                <span className="hud__photo-hint">
                  Click or press {interactKey} / Space / Esc to close
                </span>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {showRunComplete ? (
        <div
          className="hud__run-complete"
          role="dialog"
          aria-modal="true"
          aria-label="Run complete"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <WinterSnowfall density="full" />
          <div className="panel hud__run-complete-card">
            <IcicleFringe variant="panel" />
            <WinterPanelMotes />
            <div className="panel__core hud__run-complete-core">
              <span className="hud__run-complete-eyebrow">Run Complete</span>
              <p className="hud__run-complete-line">still... always right behind you &lt;3</p>
              <p className="hud__run-complete-names">Maggi &amp; Nick</p>
              <p className="hud__run-complete-note">This run is complete.</p>
              <button
                ref={returnTitleBtnRef}
                type="button"
                className="snow-button hud__run-complete-btn"
                onClick={handleReturnToTitle}
              >
                Return to Title
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {!hasModal && !showHandsHud ? <Compass /> : null}
      {!hasModal && !showHandsHud && !cinematic && (chapter === 'stormRoad' || chapter === 'afterRain' || chapter === 'signalDecay') && missionProgressText ? (
        <div className="hud__mission-pill" role="status" aria-live="polite">
          <span className="hud__mission-dot" aria-hidden="true" />
          <span>{missionProgressText}</span>
        </div>
      ) : null}
    </WinterBurstSurface>
  )
}
