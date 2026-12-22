import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createStage, type Stage } from '../hollow/stage'
import { useGame } from '../store/gameStore'
import { useStage } from '../store/stageStore'
import { audio } from '../systems/audio/audio'

export const ARRIVAL_MUSIC = '/hollow/arrival.wav'
export const LANTERN_CUE = '/hollow/lantern.wav'
export const CABIN_CUE = '/hollow/cabin.wav'
export const STORM_SOUND = '/hollow/storm.wav'
export const STORM_INSIDE = '/hollow/storm-inside.wav'
export const GUST_CUE = '/hollow/gust.wav'

// Growing the forest takes a moment, so it happens once per launch even when
// React mounts this twice.
let growing: Promise<Stage> | null = null

/** Plays a cue, and quietly drops it if the moment has passed once it loads. */
function cue(url: string, wanted: () => boolean, bus: 'music' | 'sfx' = 'music') {
  void audio.playOptional(url, bus, { loop: true }).then((playing) => {
    if (playing && !wanted()) audio.stopOptional(url, bus, 0.4)
  })
}
const during = (phase: string) => useGame.getState().phase === phase

export function CabinStage() {
  const host = useRef<HTMLDivElement>(null)
  const phase = useGame((s) => s.phase)
  const stage = useStage((s) => s.stage)
  const [cut, setCut] = useState({ n: 0, dark: false })
  const before = useRef(phase)

  useEffect(() => {
    let gone = false
    // The Mac app may play sound straight away; a browser waits for a click.
    void audio.init()
    for (const url of [ARRIVAL_MUSIC, LANTERN_CUE, CABIN_CUE, STORM_SOUND, STORM_INSIDE, GUST_CUE]) void audio.preloadOptional(url)
    growing ??= createStage('/hollow/')
    growing.then(
      (next) => {
        if (gone) return
        host.current?.appendChild(next.canvas)
        next.canvas.addEventListener('webglcontextlost', () => {
          next.idle()
          next.canvas.remove()
          useStage.setState({ status: 'failed', stage: null })
        }, { once: true })
        useStage.setState({ status: 'ready', stage: next })
        document.documentElement.dataset.webglReady = 'true'
      },
      (error: unknown) => {
        console.error('The cabin could not be built', error)
        if (!gone) useStage.setState({ status: 'failed', stage: null })
      },
    )
    return () => {
      gone = true
    }
  }, [])

  // Arrival starts its own picture; the menu is here. The veil has to be up
  // before the browser paints, or the old picture shows for a frame.
  useLayoutEffect(() => {
    const from = before.current
    before.current = phase
    if (!stage) return
    if (phase === 'title' || phase === 'credits') {
      // First thing in the game: the cabin lights itself out of the black.
      const wake = from === 'boot'
      if (stage.menu({ wake })) setCut(({ n }) => ({ n: n + 1, dark: wake || from !== 'credits' }))
    } else if (phase !== 'boot' && phase !== 'intro') stage.idle()
  }, [stage, phase])

  useEffect(() => {
    if (!stage || phase === 'boot') return
    if (phase === 'intro') {
      void audio.music('none', 1.2)
      void audio.ambience('none', 1.2)
      cue(
        STORM_SOUND,
        () => during('intro') || (during('playing') && useGame.getState().save.chapter === 'cabin'),
        'sfx',
      )
      cue(ARRIVAL_MUSIC, () => during('intro'))
      return
    }
    // Keep outdoor storm wind unbroken across the open doorway into CabinScene,
    // where CabinScene crossfades it into muffled indoor storm as the door shuts.
    const inCabin =
      (phase === 'playing' || phase === 'paused' || phase === 'journal') &&
      useGame.getState().save.chapter === 'cabin'
    audio.stopOptional(ARRIVAL_MUSIC, 'music', inCabin ? 2.0 : 1.2)
    if (!inCabin) {
      audio.stopOptional(STORM_SOUND, 'sfx', 1.6)
    }
    if (phase === 'title' || phase === 'credits') {
      void audio.ambience('mountain', 3)
      void audio.music('title', 4)
    }
  }, [stage, phase])

  return (
    <>
      <div className="cabin-stage" ref={host} />
      {/* Black lifting off the picture. */}
      {cut.n > 0 && (phase === 'title' || phase === 'credits') ? (
        <div key={cut.n} className="cabin-veil" data-dark={cut.dark} />
      ) : null}
    </>
  )
}
