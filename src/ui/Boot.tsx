import { useEffect, useMemo, useState } from 'react'
import { useGame } from '../store/gameStore'
import { useStage } from '../store/stageStore'
import { nextSweetLoadingMessage } from '../content/gameContent'

const BOOT_MIN_HOLD_MS = 2400

/**
 * Plain black with a tender message from Mari & Nick until the woods have
 * grown and been drawn once. The menu then lights itself out of the dark, so
 * there is never a half-ready picture to see.
 */
export function Boot() {
  const booted = useGame((s) => s.booted)
  const setPhase = useGame((s) => s.setPhase)
  const growing = useStage((s) => s.status === 'loading')
  const message = useMemo(() => nextSweetLoadingMessage(), [])
  const [minHeld, setMinHeld] = useState(false)

  useEffect(() => {
    const timer = window.setTimeout(() => setMinHeld(true), BOOT_MIN_HOLD_MS)
    return () => window.clearTimeout(timer)
  }, [])

  useEffect(() => {
    if (booted && !growing && minHeld) setPhase('title')
  }, [booted, growing, minHeld, setPhase])

  return (
    <div className="boot" role="status" aria-label="Loading game">
      <div className="sweet-load">
        <p className="sweet-load__text sweet-load--shimmer">{message.text}</p>
      </div>
    </div>
  )
}
