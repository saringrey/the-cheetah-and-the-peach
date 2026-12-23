import { useEffect, useState, useRef } from 'react'
import { useGame } from '../store/gameStore'
import { runtime } from '../store/runtime'
import { APPROACH_SONG, FINAL_LINE, FINAL_MEDIA } from '../content/finalMessage'
import { STORM_ENDING_FINAL_LINE, STORM_ENDING_GROUPS } from '../content/stormRoad'
import { audio } from '../systems/audio/audio'

/**
 * The final message.
 *
 * On the Rainy Overlook (`stormRoad`), reveals Nick's closing stanzas.
 * In the JEWEL parking lot, softly settles from dusk into a single calm
 * romantic keepsake photograph of Nick and Mari together — with zero explosion.
 */
export function EndingOverlay() {
  const active = useGame((s) => s.endingActive)
  const chapter = useGame((s) => s.save.chapter)
  const isStormEnding = chapter === 'stormRoad'
  const setEndingActive = useGame((s) => s.setEndingActive)
  const markEndingComplete = useGame((s) => s.markEndingComplete)
  const openParkingLotMemory = useGame((s) => s.openParkingLotMemory)
  const goToTitle = useGame((s) => s.goToTitle)
  const toggleJournal = useGame((s) => s.toggleJournal)
  const setPhase = useGame((s) => s.setPhase)
  const sceneEpoch = useGame((s) => s.sceneEpoch)

  const [visibleGroups, setVisibleGroups] = useState(0)
  const [showFinalLine, setShowFinalLine] = useState(false)
  const [showActions, setShowActions] = useState(false)
  const [photoOk, setPhotoOk] = useState(true)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])

  useEffect(() => {
    // Reset whenever the ending starts (including a replay).
    timers.current.forEach(clearTimeout)
    timers.current = []
    setVisibleGroups(0)
    setShowFinalLine(false)
    setShowActions(false)
    setPhotoOk(true)

    if (!active) {
      runtime.stormEndingActive = false
      return
    }

    if (isStormEnding) {
      runtime.stormEndingActive = true
      let t = 1200
      STORM_ENDING_GROUPS.forEach((group, i) => {
        timers.current.push(setTimeout(() => setVisibleGroups(i + 1), t))
        t += group.hold * 1000
      })
      timers.current.push(setTimeout(() => setShowFinalLine(true), t + 1400))
      timers.current.push(
        setTimeout(() => {
          setShowActions(true)
          markEndingComplete()
        }, t + 3400),
      )

      return () => {
        timers.current.forEach(clearTimeout)
        timers.current = []
        runtime.stormEndingActive = false
      }
    }

    // Calm romantic couple-photo ending — no explosion, gentle caption & actions.
    timers.current.push(
      setTimeout(() => setShowFinalLine(true), 2200),
      setTimeout(() => {
        setShowActions(true)
        markEndingComplete()
      }, 4600),
    )

    // Optional personal media, all failure-tolerant.
    if (FINAL_MEDIA.voiceRecording) {
      timers.current.push(
        setTimeout(() => {
          void audio.playOptional(FINAL_MEDIA.voiceRecording, 'music')
        }, 1200),
      )
    }
    if (FINAL_MEDIA.song) {
      void audio.preloadOptional(FINAL_MEDIA.song)
      timers.current.push(
        setTimeout(() => {
          void audio.playOptional(FINAL_MEDIA.song, 'music').then((played) => {
            if (played) audio.stopOptional(APPROACH_SONG, 'music', 2.6)
          })
        }, 1800),
      )
    }

    return () => {
      timers.current.forEach(clearTimeout)
      timers.current = []
    }
  }, [active, isStormEnding, markEndingComplete, sceneEpoch])

  // Always keep whiteLoveLight disabled on JEWEL ending entry, exit, and unmount.
  useEffect(() => {
    runtime.whiteLoveLight = 0
    return () => {
      runtime.whiteLoveLight = 0
    }
  }, [active, isStormEnding])

  if (!active) return null

  if (isStormEnding) {
    return (
      <div
        className="ending ending--storm"
        role="dialog"
        aria-modal="true"
        aria-label="The Rainy Overlook"
      >
        <div className="ending__stack ending__stack--storm">
          <div className="ending__eyebrow">LIBERTY PARK. TOTAL FUCKING DARKNESS.</div>
          {STORM_ENDING_GROUPS.slice(0, visibleGroups).map((group, i) => (
            <div className="ending__group" key={i}>
              {group.lines.map((line, j) => (
                <p key={j}>{line || '\u00a0'}</p>
              ))}
            </div>
          ))}

          {showFinalLine ? (
            <div className="ending__group ending__final-storm">
              <p>{STORM_ENDING_FINAL_LINE}</p>
            </div>
          ) : null}

          {showActions ? (
            <div className="ending__actions">
              <button
                type="button"
                className="ghost-button ghost-button--primary"
                onClick={() => {
                  audio.cue('uiConfirm')
                  audio.stopAll(0.7)
                  setEndingActive(false)
                  useGame.getState().transitionToChapter('afterRain')
                }}
              >
                Walk into the Quiet Hours
              </button>
              <button
                type="button"
                className="ghost-button"
                onClick={() => {
                  audio.cue('uiConfirm')
                  audio.stopAll(0.7)
                  setEndingActive(false)
                  useGame.getState().transitionToChapter('signalDecay')
                }}
              >
                Enter Signal Decay
              </button>
              <button
                type="button"
                className="ghost-button ghost-button--memory"
                onClick={() => {
                  audio.cue('uiConfirm')
                  audio.stopAll(0.7)
                  openParkingLotMemory()
                }}
              >
                Visit the Parking Lot Memory
              </button>
              <button
                type="button"
                className="ghost-button"
                onClick={() => {
                  audio.cue('ui')
                  setEndingActive(false)
                  setPhase('credits')
                }}
              >
                Credits
              </button>
              <button
                type="button"
                className="ghost-button"
                onClick={() => {
                  audio.cue('uiBack')
                  audio.stopAll(1.2)
                  setEndingActive(false)
                  goToTitle()
                }}
              >
                Return to the title
              </button>
            </div>
          ) : null}
        </div>
      </div>
    )
  }

  return (
    <div
      className="ending ending--together"
      role="dialog"
      aria-modal="true"
      aria-label="Nick and Mari together"
    >
      <div className="ending__together-wrap">
        {FINAL_MEDIA.togetherPhotograph && photoOk ? (
          <figure className="ending__together-frame">
            <img
              className="ending__together-photo"
              src={FINAL_MEDIA.togetherPhotograph}
              alt={FINAL_MEDIA.togetherPhotographAlt}
              onError={() => setPhotoOk(false)}
            />
          </figure>
        ) : null}

        {showFinalLine ? <p className="ending__together-caption">{FINAL_LINE}</p> : null}

        {showActions ? (
          <div className="ending__actions">
            <button
              type="button"
              className="ghost-button"
              onClick={() => {
                audio.cue('ui')
                setEndingActive(false)
                toggleJournal()
              }}
            >
              Open the journal
            </button>
            <button
              type="button"
              className="ghost-button"
              onClick={() => {
                audio.cue('ui')
                setEndingActive(false)
                setPhase('credits')
              }}
            >
              Credits
            </button>
            <button
              type="button"
              className="ghost-button"
              onClick={() => {
                audio.cue('uiBack')
                audio.stopAll(1.2)
                setEndingActive(false)
                goToTitle()
              }}
            >
              Return to the title
            </button>
          </div>
        ) : null}
      </div>
    </div>
  )
}
