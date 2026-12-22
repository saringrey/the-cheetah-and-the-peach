import type { UnsentDraftId } from '../content/afterRain'

/**
 * Tiny module-level store for the "After Rain" overlays (unsent drafts and the
 * frosted conservatory glass). The 3D scene calls these setters without any
 * React dependency; `AfterRainOverlays` subscribes via useSyncExternalStore.
 */
export type AfterRainOverlayState =
  | { kind: 'none' }
  | { kind: 'draft'; draftId: UnsentDraftId; onRelease: (id: UnsentDraftId) => void }
  | { kind: 'frost'; onComplete: () => void }

const CLOSED: AfterRainOverlayState = { kind: 'none' }

let state: AfterRainOverlayState = CLOSED
const listeners = new Set<() => void>()

function publish(next: AfterRainOverlayState) {
  if (next === state) return
  state = next
  for (const listener of listeners) listener()
}

export function openDraftOverlay(
  draftId: UnsentDraftId,
  onRelease: (id: UnsentDraftId) => void,
): void {
  publish({ kind: 'draft', draftId, onRelease })
}

export function openFrostGlassOverlay(onComplete: () => void): void {
  publish({ kind: 'frost', onComplete })
}

export function closeAfterRainOverlay(): void {
  publish(CLOSED)
}

export function subscribeAfterRainOverlay(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getAfterRainOverlayState(): AfterRainOverlayState {
  return state
}

export const afterRainOverlayUi = {
  subscribe: subscribeAfterRainOverlay,
  getSnapshot: getAfterRainOverlayState,
}
