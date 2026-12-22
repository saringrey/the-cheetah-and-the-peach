import { create } from 'zustand'
import type { Stage } from '../hollow/stage'
import type { GamePhase } from '../types'
import { useGame } from './gameStore'

/**
 * The snowy woods behind the menu. Kept apart from the game store because it
 * lives for the whole session and has nothing to do with progress.
 */
interface StageState {
  status: 'loading' | 'ready' | 'failed'
  stage: Stage | null
}
export const useStage = create<StageState>(() => ({ status: 'loading', stage: null }))

const STAGE_PHASES: readonly GamePhase[] = ['boot', 'intro', 'title', 'credits']
export const isStagePhase = (phase: GamePhase) => STAGE_PHASES.includes(phase)

/** True while the stage, rather than the story canvas, fills the window. */
export function useStageCovers() {
  const failed = useStage((s) => s.status === 'failed')
  const phase = useGame((s) => s.phase)
  return !failed && isStagePhase(phase)
}
