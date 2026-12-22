import { useSyncExternalStore } from 'react'

/**
 * Tiny module-level store for the Signal Decay HUD. The 3D scene pushes
 * telemetry (a few times a second) and registers handlers for the physics
 * actions; the HUD subscribes via useSyncExternalStore. No React dependency in
 * the setters.
 */
export interface SignalDecayTelemetry {
  /** 0..3 sectors compiled. */
  coherence: number
  sectorsTotal: number
  bodies: number
  awake: number
  /** 0..1, 1 = fully decayed. */
  decay: number
  lowGravity: boolean
  /** 0..1 where 1 = ready. */
  pulseCooldown: number
  spawnedCount: number
  spawnCap: number
}

export interface SignalDecayHandlers {
  pulse: () => void
  spawn: () => void
  toggleGravity: () => void
}

const INITIAL: SignalDecayTelemetry = {
  coherence: 0,
  sectorsTotal: 3,
  bodies: 0,
  awake: 0,
  decay: 1,
  lowGravity: false,
  pulseCooldown: 1,
  spawnedCount: 0,
  spawnCap: 12,
}

let snapshot: SignalDecayTelemetry = INITIAL
let handlers: SignalDecayHandlers | null = null
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

export function setSignalDecayTelemetry(partial: Partial<SignalDecayTelemetry>): void {
  let changed = false
  for (const key of Object.keys(partial) as (keyof SignalDecayTelemetry)[]) {
    const value = partial[key]
    if (value !== undefined && value !== snapshot[key]) {
      changed = true
      break
    }
  }
  if (!changed) return
  const next = { ...snapshot }
  for (const key of Object.keys(partial) as (keyof SignalDecayTelemetry)[]) {
    const value = partial[key]
    if (value !== undefined) (next as Record<string, unknown>)[key] = value
  }
  snapshot = next
  emit()
}

export function registerSignalDecayHandlers(h: SignalDecayHandlers | null): () => void {
  handlers = h
  return () => {
    if (handlers === h) handlers = null
  }
}

export function triggerSignalPulse(): void {
  handlers?.pulse()
}

export function triggerSignalSpawn(): void {
  handlers?.spawn()
}

export function triggerSignalGravityToggle(): void {
  handlers?.toggleGravity()
}

export function resetSignalDecayState(): void {
  if (snapshot === INITIAL) return
  snapshot = INITIAL
  emit()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshot(): SignalDecayTelemetry {
  return snapshot
}

export function useSignalDecayTelemetry(): SignalDecayTelemetry {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
