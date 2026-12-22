import { useCallback, useEffect, useRef, useState } from 'react'
import { ARRIVAL_MUSIC, CABIN_CUE, LANTERN_CUE, STORM_SOUND } from '../app/CabinStage'
import { OPENING_LINE } from '../content/gameContent'
import type { ArrivalHandlers } from '../hollow/stage'
import { useGame } from '../store/gameStore'
import { useStage } from '../store/stageStore'
import { audio } from '../systems/audio/audio'
import { IcicleFringe, WinterBurstSurface, WinterPanelMotes } from './Settings'

/** Milliseconds from reaching the door to full black, and on to the room. */
const DARK_AFTER = 950
const INSIDE_AFTER = 2450
const SKIP_AFTER = 700

/**
 * Mutually exclusive arrival labels and breathing-gap timings so no two labels
 * ever appear, overlap, or swap back-to-back without a clear pause.
 */
type ArrivalBeat = 'idle' | 'opening' | 'hint' | 'alone' | 'behind' | 'done'

const BREATH_MS = 700
const OPENING_DELAY_MS = 650
const OPENING_HOLD_MS = 2800
const OPENING_HOLD_WALKING_MS = 2200
const ALONE_HOLD_MS = 3500
const BEHIND_HOLD_MS = 3800

const FADE_OUT_MS: Record<ArrivalBeat, number> = {
  idle: 0,
  opening: 700,
  hint: 500,
  alone: 650,
  behind: 800,
  done: 0,
}

type WalkArrivalHandlers = ArrivalHandlers & {
  onWalk?: (distance: number, walking: number, door: number) => void
}

/**
 * The first level, part one: in from the storm. A gust clears from her face,
 * then she waits for the player; once she walks into the snow she speaks, a
 * frosted background cue answers softly after a clear pause, and at the door
 * the light swells, the hinge creaks open, the picture goes black, and the
 * story carries on inside.
 */
export function Arrival() {
  const stage = useStage((s) => s.stage)
  const setPhase = useGame((s) => s.setPhase)
  const goToTitle = useGame((s) => s.goToTitle)
  const [beat, setBeat] = useState<ArrivalBeat>('idle')
  const [dark, setDark] = useState<false | 'slow' | 'quick'>(false)
  const timers = useRef<number[]>([])
  const beatTimerRef = useRef<number | null>(null)
  const beatRef = useRef<ArrivalBeat>('idle')
  const enteredRef = useRef(false)
  const darkRef = useRef(false)
  const startedRef = useRef(false)
  const openedAtRef = useRef(0)
  const clearAtRef = useRef(0)
  const walkRef = useRef({
    distance: 0,
    walking: 0,
    door: -1,
    aloneShown: false,
    behindShown: false,
    readyForBehind: false,
  })

  const later = useCallback((run: () => void, ms: number) => {
    timers.current.push(window.setTimeout(run, ms))
  }, [])
  const clearBeatTimer = useCallback(() => {
    if (beatTimerRef.current !== null) {
      window.clearTimeout(beatTimerRef.current)
      beatTimerRef.current = null
    }
  }, [])
  const clearTimers = useCallback(() => {
    clearBeatTimer()
    timers.current.forEach((id) => window.clearTimeout(id))
    timers.current.length = 0
  }, [clearBeatTimer])

  const enterCabin = useCallback(() => {
    if (enteredRef.current) return
    enteredRef.current = true
    // Paint solid black on the incoming HUD before CabinScene mounts.
    useGame.getState().setFade(1)
    setPhase('playing')
  }, [setPhase])

  const setActiveBeat = useCallback((next: ArrivalBeat) => {
    beatRef.current = next
    setBeat(next)
  }, [])

  const tryAdvanceAfterGap = useCallback(function advance() {
    if (darkRef.current || beatRef.current !== 'idle') return
    if (performance.now() < clearAtRef.current) return
    const w = walkRef.current
    if (w.door >= 0) return

    if (!startedRef.current) {
      setActiveBeat('hint')
      return
    }
    if (!w.aloneShown && w.distance >= 2.4 && w.walking >= 1.5) {
      w.aloneShown = true
      setActiveBeat('alone')
      clearBeatTimer()
      beatTimerRef.current = window.setTimeout(() => {
        if (darkRef.current || beatRef.current !== 'alone') return
        setActiveBeat('idle')
        clearAtRef.current = performance.now() + FADE_OUT_MS.alone + BREATH_MS
        beatTimerRef.current = window.setTimeout(() => {
          clearAtRef.current = 0
          w.readyForBehind = true
          advance()
        }, FADE_OUT_MS.alone + BREATH_MS)
      }, ALONE_HOLD_MS)
      return
    }
    if (w.readyForBehind && !w.behindShown) {
      w.behindShown = true
      setActiveBeat('behind')
      clearBeatTimer()
      beatTimerRef.current = window.setTimeout(() => {
        if (darkRef.current || beatRef.current !== 'behind') return
        setActiveBeat('done')
      }, BEHIND_HOLD_MS)
    }
  }, [clearBeatTimer, setActiveBeat])

  const dismissBeat = useCallback((expected: ArrivalBeat, onReady?: () => void) => {
    if (darkRef.current || beatRef.current !== expected) return
    clearBeatTimer()
    setActiveBeat('idle')
    const waitMs = FADE_OUT_MS[expected] + BREATH_MS
    clearAtRef.current = performance.now() + waitMs
    beatTimerRef.current = window.setTimeout(() => {
      clearAtRef.current = 0
      onReady?.()
      tryAdvanceAfterGap()
    }, waitMs)
  }, [clearBeatTimer, setActiveBeat, tryAdvanceAfterGap])

  const skip = useCallback(() => {
    if (enteredRef.current) return
    clearTimers()
    darkRef.current = true
    setActiveBeat('done')
    audio.stopOptional(ARRIVAL_MUSIC, 'music', 1.2)
    setDark((was) => was || 'quick')
    later(enterCabin, SKIP_AFTER)
  }, [clearTimers, enterCabin, later, setActiveBeat])

  useEffect(() => {
    // Automated runs, and machines that cannot draw the woods, begin indoors.
    if (!stage || new URLSearchParams(window.location.search).has('alwaysRun')) {
      enterCabin()
      return
    }

    beatTimerRef.current = window.setTimeout(() => {
      if (darkRef.current || beatRef.current !== 'idle') return
      openedAtRef.current = performance.now()
      setActiveBeat('opening')
      const holdMs = startedRef.current ? OPENING_HOLD_WALKING_MS : OPENING_HOLD_MS
      beatTimerRef.current = window.setTimeout(() => dismissBeat('opening'), holdMs)
    }, OPENING_DELAY_MS)

    const handlers: WalkArrivalHandlers = {
      onStart: () => {
        startedRef.current = true
        if (beatRef.current === 'hint') {
          dismissBeat('hint')
        } else if (beatRef.current === 'opening') {
          const elapsed = performance.now() - openedAtRef.current
          const remaining = Math.max(0, OPENING_HOLD_WALKING_MS - elapsed)
          clearBeatTimer()
          beatTimerRef.current = window.setTimeout(() => dismissBeat('opening'), remaining)
        }
      },
      onStep: (_, weight) => audio.footstep('snow', weight),
      onLight: (which) => void audio.playOptional(which === 'cabin' ? CABIN_CUE : LANTERN_CUE, 'music'),
      onWalk: (distance, walking, door) => {
        const w = walkRef.current
        w.distance = distance
        w.walking = walking
        w.door = door
        if (door >= 0 || darkRef.current) {
          if (beatRef.current !== 'done') {
            clearBeatTimer()
            setActiveBeat('done')
          }
          return
        }
        tryAdvanceAfterGap()
      },
      onDoor: () => {
        darkRef.current = true
        clearBeatTimer()
        setActiveBeat('done')
        audio.stopOptional(ARRIVAL_MUSIC, 'music', 2.4)
        audio.cue('doorCreak')
        later(() => audio.cue('doorOpen'), 650)
        later(() => setDark('slow'), DARK_AFTER)
        later(enterCabin, INSIDE_AFTER)
      },
    }
    stage.arrive(handlers)
    return () => {
      clearTimers()
    }
  }, [stage, later, clearTimers, clearBeatTimer, dismissBeat, enterCabin, setActiveBeat, tryAdvanceAfterGap])

  useEffect(() => {
    const menu = () => {
      audio.stopOptional(STORM_SOUND, 'sfx', 1.4)
      goToTitle()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Escape') return
      e.preventDefault()
      e.stopImmediatePropagation()
      menu()
    }
    window.addEventListener('keydown', onKey, true)
    const pads = window.setInterval(() => {
      if (navigator.getGamepads?.().some((p) => p?.buttons[9]?.pressed)) menu()
    }, 80)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.clearInterval(pads)
    }
  }, [goToTitle])

  const openingShown = beat === 'opening'
  const hintShown = beat === 'hint'
  const speechShown = beat === 'alone'
  const cueShown = beat === 'behind'

  return (
    <WinterBurstSurface className="arrival">
      <div className="arrival__cue" data-shown={cueShown} aria-hidden={!cueShown} role="status">
        <IcicleFringe variant="prompt" />
        <WinterPanelMotes count={3} />
        <span className="arrival__cue-text">only a few steps behind</span>
      </div>
      <div className="arrival__vignette" aria-hidden="true" />
      <p className="arrival__opening" data-shown={openingShown} aria-hidden={!openingShown} role="status">
        {OPENING_LINE}
      </p>
      <div className="arrival__speech" data-shown={speechShown} aria-hidden={!speechShown} role="status">
        <IcicleFringe variant="prompt" />
        <WinterPanelMotes count={3} />
        <span className="arrival__speaker">Wren</span>
        <p className="arrival__line">it is so quiet out here</p>
      </div>
      <p className="arrival__hint" data-shown={hintShown} aria-hidden={!hintShown} role="status">
        Hold <kbd>W</kbd> to keep walking
      </p>
      <button type="button" className="snow-button arrival__skip" onClick={skip}>
        Skip to the cabin
      </button>
      <div className="arrival__dark" data-on={dark !== false} data-quick={dark === 'quick'} />
    </WinterBurstSurface>
  )
}
