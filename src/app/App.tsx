import { useEffect, useRef } from 'react'
import { GameCanvas } from './GameCanvas'
import { CabinStage } from './CabinStage'
import { useStageCovers } from '../store/stageStore'
import { useGame } from '../store/gameStore'
import { audio } from '../systems/audio/audio'
import { exitPointerLock } from '../game/input/input'
import { Boot } from '../ui/Boot'
import { TitleMenu } from '../ui/TitleMenu'
import { Arrival } from '../ui/Arrival'
import { Hud } from '../ui/Hud'
import { PauseMenu } from '../ui/PauseMenu'
import { Journal } from '../ui/Journal'
import { Credits } from '../ui/Credits'
import { EndingOverlay } from '../ui/EndingOverlay'
import { DebugPanel } from '../ui/DebugPanel'
import { ErrorBoundary } from '../ui/ErrorBoundary'
import { Sketchbook } from '../ui/Sketchbook'
import { AfterRainOverlays } from '../ui/AfterRainOverlays'
import { SignalDecayHud } from '../ui/SignalDecayHud'

export function App() {
  const phase = useGame((s) => s.phase)
  const booted = useGame((s) => s.booted)
  const boot = useGame((s) => s.boot)
  const covered = useStageCovers()
  const settings = useGame((s) => s.settings)
  const textScale = settings.textScale
  const shellRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    boot()
  }, [boot])

  // Keep the audio engine's mix in step with the settings menu.
  useEffect(() => {
    audio.applySettings(settings)
  }, [settings])

  // Accessibility: text scale is a CSS custom property so every overlay follows it.
  useEffect(() => {
    document.documentElement.style.setProperty('--text-scale', String(textScale))
    document.documentElement.classList.toggle('high-contrast', settings.highContrastPrompts)
  }, [textScale, settings.highContrastPrompts])

  // Pointer lock follows the phase: locked while playing, released in every menu.
  useEffect(() => {
    const el = shellRef.current
    if (!el) return
    if (phase !== 'playing') exitPointerLock()
  }, [phase])

  // The first click anywhere is the gesture that unlocks Web Audio.
  useEffect(() => {
    const start = () => {
      void audio.init()
    }
    window.addEventListener('pointerdown', start, { once: true })
    window.addEventListener('keydown', start, { once: true })
    return () => {
      window.removeEventListener('pointerdown', start)
      window.removeEventListener('keydown', start)
    }
  }, [])

  // Nothing plays while the window is hidden.
  useEffect(() => {
    const onVisibility = () => (document.hidden ? audio.suspend() : audio.resume())
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  const onShellPointerDown = () => {
    // The view is turned by dragging, so the pointer is never captured.
    void audio.init()
  }

  return (
    <ErrorBoundary>
      <div className="shell" ref={shellRef} data-stage={covered} onPointerDown={onShellPointerDown}>
        <CabinStage />
        <GameCanvas />

        {!booted || phase === 'boot' ? <Boot /> : null}
        {phase === 'intro' ? <Arrival /> : null}
        {phase === 'title' ? <TitleMenu /> : null}
        {phase === 'playing' || phase === 'journal' || phase === 'paused' ? <Hud /> : null}
        {phase === 'paused' ? <PauseMenu /> : null}
        {phase === 'journal' ? <Journal /> : null}
        {phase === 'credits' ? <Credits /> : null}
        <Sketchbook />
        <SignalDecayHud />
        <AfterRainOverlays />
        <EndingOverlay />
        <DebugPanel />
      </div>
    </ErrorBoundary>
  )
}
