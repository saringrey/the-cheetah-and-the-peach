import { create } from 'zustand'
import type { ChapterId, GamePhase, SaveData, Settings, InteractionVerb } from '../types'
import {
  emptySave,
  loadSave,
  writeSave,
  clearSave,
  loadSettings,
  writeSettings,
  DEFAULT_SETTINGS,
  hasSave,
} from '../game/save/save'
import type { DialogueLine } from '../content/dialogue'
import {
  CHAPTER_TITLES,
  LIBERTY_PARK_INTERSTITIAL,
  SWEET_LOADING_MESSAGES,
  nextSweetLoadingMessage,
  type SweetLoadingMessage,
} from '../content/gameContent'
import { runtime } from './runtime'

export interface PromptState {
  verb: InteractionVerb
  label?: string
  /** 0..1 while a hold-to-interact is in progress. */
  hold: number
}

export interface ChapterCard {
  title: string
  subtitle?: string
  key: number
}

export interface ToastState {
  text: string
  key: number
}

/**
 * `murmur` is a passer-by talking about her; `love` is him.
 *
 * They are the same mechanism and deliberately opposite treatments — cold, small
 * and off to the side versus warm and centred — because the whole point is that
 * one of these voices is worth listening to and the rest never were.
 */
export type WhisperKind = 'murmur' | 'love'

export interface WhisperState {
  text: string
  kind: WhisperKind
  key: number
}

export interface ChapterTransitionOptions {
  /**
   * `interstitial` keeps the long black prose card.
   * `dissolve` uses only a slow visual fade for continuous locations.
   */
  mode?: 'interstitial' | 'dissolve'
}

export type HudBlockerKey = 'inspectPhoto' | 'runComplete' | 'handsHud' | 'afterRainOverlay'

interface GameState {
  // ── lifecycle ───────────────────────────────────────────────────────────
  phase: GamePhase
  booted: boolean
  loadProgress: number
  hasExistingSave: boolean

  // ── progression ─────────────────────────────────────────────────────────
  save: SaveData
  /** Bumps whenever the active scene should hard-reset (new game / chapter jump). */
  sceneEpoch: number

  // ── presentation ────────────────────────────────────────────────────────
  settings: Settings
  prompt: PromptState | null
  dialogue: DialogueLine[] | null
  dialogueIndex: number
  chapterCard: ChapterCard | null
  toast: ToastState | null
  savingIndicator: boolean
  /** True while an authored camera move owns the camera. */
  cinematic: boolean
  /** Set once a cinematic has run long enough to be skippable. */
  cinematicSkippable: boolean
  /** Full-screen fade, 0 = clear, 1 = opaque black. */
  fade: number
  /** A single line of prose centered on screen, or null. */
  narration: string | null
  /**
   * A whisper: either something half-heard from a passer-by, or his voice.
   *
   * Kept separate from `narration` so the two can be on screen at once and so
   * they can look completely different — a scene setting narration must never
   * silently wipe a whisper that is mid-read.
   */
  whisper: WhisperState | null
  /** Full-screen black card shown between chapters, or null. */
  interstitial: string | null
  /** Structured Mari & Nick message displayed inside the interstitial card. */
  interstitialMessage: SweetLoadingMessage | null
  /** Ending overlay is active. */
  endingActive: boolean
  /** The written message has finished and the windshield callback may begin. */
  endingCallbackReady: boolean
  /** The quiet callback shot completed; ending actions may now appear. */
  endingCallbackDone: boolean

  // ── actions ─────────────────────────────────────────────────────────────
  boot: () => void
  setLoadProgress: (v: number) => void
  newGame: () => void
  continueGame: () => void
  replayEnding: () => void
  openParkingLotMemory: () => void
  openAfterRainMemory: () => void
  openSignalDecayMemory: () => void
  goToTitle: () => void
  setPhase: (p: GamePhase) => void
  togglePause: () => void
  toggleJournal: () => void

  setChapter: (c: ChapterId, opts?: { silent?: boolean }) => void
  setCheckpoint: (position: [number, number, number], facing: number) => void
  collectMemory: (id: string) => void
  completeTownTask: (id: string) => void
  completeConstellation: (id: string) => void
  markReachedParkingLot: () => void
  markEndingComplete: () => void
  resetProgress: () => void
  /** Debug-safe recovery: release presentation holds without touching progress. */
  recoverControl: () => void
  addPlayTime: (seconds: number) => void

  setPrompt: (p: PromptState | null) => void
  startDialogue: (lines: DialogueLine[]) => void
  advanceDialogue: () => void
  endDialogue: () => void
  showChapterCard: (title: string, subtitle?: string) => void
  clearChapterCard: () => void
  showToast: (text: string) => void
  clearToast: () => void
  setNarration: (text: string | null) => void
  /** Show a whisper. `kind` picks the treatment; passing null clears it. */
  showWhisper: (text: string, kind: WhisperKind) => void
  clearWhisper: () => void
  setInterstitial: (text: string | SweetLoadingMessage | null) => void
  /** Fade out, optionally hold a black card, swap chapter, fade back in. */
  transitionToChapter: (
    c: ChapterId,
    line?: string | SweetLoadingMessage,
    options?: ChapterTransitionOptions,
  ) => void

  setCinematic: (v: boolean) => void
  setCinematicSkippable: (v: boolean) => void
  setFade: (v: number) => void
  setEndingActive: (v: boolean) => void
  setEndingCallbackReady: (v: boolean) => void
  setEndingCallbackDone: (v: boolean) => void
  setHudBlocker: (key: HudBlockerKey, active: boolean) => void

  updateSettings: (patch: Partial<Settings>) => void
  resetSettings: () => void

  persist: () => void
}

/** The line held on the black card between chapters. Editable in gameContent. */
const FADE_OUT_MS = 1200
const SCENE_FADE_IN_MS = 1400
const INTERSTITIAL_MS = 10_000
const QUICK_SWEET_LOAD_MS = 1250
let transitioning = false
/** Every timer a running transition owns, so a new game can cancel them. */
let transitionTimers: ReturnType<typeof setTimeout>[] = []
let quickLoadTimer: ReturnType<typeof setTimeout> | null = null

/**
 * HUD pacing constants.
 *
 * Floating story labels (chapterCard, narration, whisper) share one lane and
 * queue behind one another with a minimum readable dwell time and a silent
 * breathing pause after fading out, so two labels never overlap or snap in
 * back-to-back. Toasts have their own non-overlapping queue.
 */
const STORY_EXIT_FADE_MS = 280
const STORY_BREATH_GAP_MS = 650
const TOAST_EXIT_FADE_MS = 260
const TOAST_BREATH_GAP_MS = 520

const STORY_DWELL = {
  chapterCard: { priority: 3, minMs: 3300, fadeStartMs: 4350, maxMs: 5800 },
  narration: { priority: 2, minMs: 2500, fadeStartMs: null, maxMs: null },
  love: { priority: 1, minMs: 2400, fadeStartMs: 6100, maxMs: 7500 },
  murmur: { priority: 0, minMs: 1800, fadeStartMs: 2900, maxMs: 4200 },
} as const

const TOAST_MIN_MS = 2200
const TOAST_FADE_START_MS = 4100
const TOAST_MAX_MS = 4800
const MAX_STORY_QUEUE = 5
const MAX_TOAST_QUEUE = 4

type StorySpec =
  | {
      kind: 'chapterCard'
      title: string
      subtitle?: string
      priority: 3
      minMs: number
      fadeStartMs: number
      maxMs: number
    }
  | {
      kind: 'narration'
      text: string
      priority: 2
      minMs: number
      fadeStartMs: null
      maxMs: null
      enqueuedAt: number
      pendingClear?: boolean
    }
  | {
      kind: 'whisper'
      text: string
      whisperKind: WhisperKind
      priority: 1 | 0
      minMs: number
      fadeStartMs: number
      maxMs: number
    }

interface ActiveStory {
  spec: StorySpec
  shownAt: number
  elapsedBeforePause: number
  pausedAt: number | null
  wasQueued: boolean
  pendingClear: boolean
}

interface ActiveToast {
  text: string
  shownAt: number
  elapsedBeforePause: number
  pausedAt: number | null
}

let activeStory: ActiveStory | null = null
let storyQueue: StorySpec[] = []
let activeStoryTimer: ReturnType<typeof setTimeout> | null = null
let storyDequeueTimer: ReturnType<typeof setTimeout> | null = null
let storyCooldownUntil = 0

let activeToast: ActiveToast | null = null
let toastQueue: string[] = []
let activeToastTimer: ReturnType<typeof setTimeout> | null = null
let toastDequeueTimer: ReturnType<typeof setTimeout> | null = null
let toastCooldownUntil = 0

const hudBlockers = new Set<HudBlockerKey>()

function clearTimer(timer: ReturnType<typeof setTimeout> | null): null {
  if (timer) clearTimeout(timer)
  return null
}

function clearAllQueuedLabels() {
  quickLoadTimer = clearTimer(quickLoadTimer)
  activeStoryTimer = clearTimer(activeStoryTimer)
  storyDequeueTimer = clearTimer(storyDequeueTimer)
  activeToastTimer = clearTimer(activeToastTimer)
  toastDequeueTimer = clearTimer(toastDequeueTimer)
  activeStory = null
  storyQueue = []
  storyCooldownUntil = 0
  activeToast = null
  toastQueue = []
  toastCooldownUntil = 0
}

function isSameStorySpec(a: StorySpec, b: StorySpec): boolean {
  if (a.kind !== b.kind) return false
  if (a.kind === 'chapterCard' && b.kind === 'chapterCard') {
    return a.title === b.title && a.subtitle === b.subtitle
  }
  if (a.kind === 'narration' && b.kind === 'narration') {
    return a.text === b.text
  }
  if (a.kind === 'whisper' && b.kind === 'whisper') {
    return a.text === b.text && a.whisperKind === b.whisperKind
  }
  return false
}

function getStoryElapsed(active: ActiveStory, now = Date.now()): number {
  return active.elapsedBeforePause + (active.pausedAt !== null ? 0 : Math.max(0, now - active.shownAt))
}

function getToastElapsed(active: ActiveToast, now = Date.now()): number {
  return active.elapsedBeforePause + (active.pausedAt !== null ? 0 : Math.max(0, now - active.shownAt))
}

function isBlockedForHud(state: GameState): boolean {
  return (
    state.phase === 'paused' ||
    state.phase === 'journal' ||
    state.dialogue !== null ||
    state.interstitial !== null ||
    state.endingActive ||
    hudBlockers.size > 0
  )
}

function hasAnyActiveStoryInState(state: GameState): boolean {
  return Boolean(state.chapterCard || state.narration || state.whisper)
}

/**
 * Abandon any in-flight chapter transition and hand control back.
 *
 * Starting a new game, loading a save, or bailing to the title in the middle of
 * a transition used to leave `transitioning` latched true and the control hold
 * still taken — the next chapter change was silently ignored and the player
 * could not move. Everything about a transition is torn down here.
 */
function resetControlState() {
  transitionTimers.forEach(clearTimeout)
  transitionTimers = []
  transitioning = false
  clearAllQueuedLabels()
  runtime.releaseAllControl()
}

let toastKey = 0
let cardKey = 0
let whisperKey = 0
let saveIndicatorTimer: ReturnType<typeof setTimeout> | null = null
/** True while visiting the standalone Parking Lot keepsake without altering story progress on disk. */
let visitingMemory = false

export const useGame = create<GameState>((set, get) => {
  const clearStoryFieldsInStore = () => {
    const s = get()
    if (s.chapterCard !== null || s.narration !== null || s.whisper !== null) {
      set({ chapterCard: null, narration: null, whisper: null })
    }
  }

  const presentStorySpec = (spec: StorySpec, wasQueued: boolean) => {
    const now = Date.now()
    activeStory = {
      spec,
      shownAt: now,
      elapsedBeforePause: 0,
      pausedAt: null,
      wasQueued,
      pendingClear: spec.kind === 'narration' ? Boolean(spec.pendingClear) : false,
    }
    if (spec.kind === 'chapterCard') {
      set({
        chapterCard: { title: spec.title, subtitle: spec.subtitle, key: ++cardKey },
        narration: null,
        whisper: null,
      })
    } else if (spec.kind === 'narration') {
      set({
        chapterCard: null,
        narration: spec.text,
        whisper: null,
      })
    } else {
      set({
        chapterCard: null,
        narration: null,
        whisper: { text: spec.text, kind: spec.whisperKind, key: ++whisperKey },
      })
    }
    scheduleActiveStoryTimer()
  }

  const scheduleNextStoryDequeue = () => {
    storyDequeueTimer = clearTimer(storyDequeueTimer)
    if (activeStory || !storyQueue.length) return
    const s = get()
    if (hasAnyActiveStoryInState(s) || isBlockedForHud(s)) return
    const waitMs = Math.max(0, storyCooldownUntil - Date.now())
    storyDequeueTimer = setTimeout(() => {
      storyDequeueTimer = null
      if (activeStory || !storyQueue.length) return
      const cur = get()
      if (hasAnyActiveStoryInState(cur) || isBlockedForHud(cur)) return
      if (storyCooldownUntil - Date.now() > 0) {
        scheduleNextStoryDequeue()
        return
      }
      const next = storyQueue.shift()!
      presentStorySpec(next, true)
    }, waitMs)
  }

  const exitActiveStory = (wasNaturalExpiry: boolean) => {
    activeStoryTimer = clearTimer(activeStoryTimer)
    activeStory = null
    clearStoryFieldsInStore()
    storyCooldownUntil =
      Date.now() + (wasNaturalExpiry ? STORY_BREATH_GAP_MS : STORY_EXIT_FADE_MS + STORY_BREATH_GAP_MS)
    scheduleNextStoryDequeue()
  }

  function scheduleActiveStoryTimer() {
    activeStoryTimer = clearTimer(activeStoryTimer)
    const cur = activeStory
    if (!cur || cur.pausedAt !== null) return
    const elapsed = getStoryElapsed(cur)
    const shouldYield = storyQueue.length > 0 || cur.pendingClear
    let targetMs: number | null = cur.spec.maxMs
    if (shouldYield) {
      if (
        cur.spec.fadeStartMs !== null &&
        cur.spec.maxMs !== null &&
        elapsed >= cur.spec.fadeStartMs
      ) {
        targetMs = cur.spec.maxMs
      } else {
        targetMs = cur.spec.minMs
      }
    }
    if (targetMs === null) return
    const waitMs = Math.max(0, targetMs - elapsed)
    activeStoryTimer = setTimeout(() => {
      activeStoryTimer = null
      const live = activeStory
      if (!live || live.pausedAt !== null) return
      const finalElapsed = getStoryElapsed(live)
      const wasNatural = live.spec.maxMs !== null && finalElapsed >= live.spec.maxMs - 100
      exitActiveStory(wasNatural)
    }, waitMs)
  }

  const enqueueOrShowStory = (spec: StorySpec) => {
    if (activeStory && isSameStorySpec(activeStory.spec, spec)) {
      if (activeStory.spec.kind === 'narration') activeStory.pendingClear = false
      return
    }
    if (storyQueue.some((item) => isSameStorySpec(item, spec))) return

    if (spec.kind === 'whisper' && spec.whisperKind === 'murmur') {
      const hasLoveActive =
        activeStory?.spec.kind === 'whisper' && activeStory.spec.whisperKind === 'love'
      const hasLoveQueued = storyQueue.some(
        (item) => item.kind === 'whisper' && item.whisperKind === 'love',
      )
      if (hasLoveActive || hasLoveQueued) return
    }
    if (spec.kind === 'whisper' && spec.whisperKind === 'love') {
      storyQueue = storyQueue.filter(
        (item) => !(item.kind === 'whisper' && item.whisperKind === 'murmur'),
      )
    }

    const s = get()
    const isLoveWhisper = spec.kind === 'whisper' && spec.whisperKind === 'love'
    if (
      isLoveWhisper &&
      !isBlockedForHud(s) &&
      activeStory?.spec.kind === 'whisper' &&
      activeStory.spec.whisperKind === 'murmur'
    ) {
      activeStoryTimer = clearTimer(activeStoryTimer)
      activeStory = null
      presentStorySpec(spec, false)
      return
    }
    if (
      !activeStory &&
      !hasAnyActiveStoryInState(s) &&
      !isBlockedForHud(s) &&
      (Date.now() >= storyCooldownUntil || isLoveWhisper)
    ) {
      presentStorySpec(spec, false)
      return
    }

    storyQueue.push(spec)
    storyQueue.sort((a, b) => b.priority - a.priority)
    if (storyQueue.length > MAX_STORY_QUEUE) {
      storyQueue.length = MAX_STORY_QUEUE
    }
    if (activeStory) scheduleActiveStoryTimer()
    else scheduleNextStoryDequeue()
  }

  const presentToast = (text: string) => {
    activeToast = {
      text,
      shownAt: Date.now(),
      elapsedBeforePause: 0,
      pausedAt: null,
    }
    set({ toast: { text, key: ++toastKey } })
    scheduleActiveToastTimer()
  }

  const scheduleNextToastDequeue = () => {
    toastDequeueTimer = clearTimer(toastDequeueTimer)
    if (activeToast || !toastQueue.length) return
    const s = get()
    if (s.toast !== null || isBlockedForHud(s)) return
    const waitMs = Math.max(0, toastCooldownUntil - Date.now())
    toastDequeueTimer = setTimeout(() => {
      toastDequeueTimer = null
      if (activeToast || !toastQueue.length) return
      const cur = get()
      if (cur.toast !== null || isBlockedForHud(cur)) return
      if (toastCooldownUntil - Date.now() > 0) {
        scheduleNextToastDequeue()
        return
      }
      const next = toastQueue.shift()!
      presentToast(next)
    }, waitMs)
  }

  const exitActiveToast = (wasNaturalExpiry: boolean) => {
    activeToastTimer = clearTimer(activeToastTimer)
    activeToast = null
    if (get().toast !== null) set({ toast: null })
    toastCooldownUntil =
      Date.now() + (wasNaturalExpiry ? TOAST_BREATH_GAP_MS : TOAST_EXIT_FADE_MS + TOAST_BREATH_GAP_MS)
    scheduleNextToastDequeue()
  }

  function scheduleActiveToastTimer() {
    activeToastTimer = clearTimer(activeToastTimer)
    const cur = activeToast
    if (!cur || cur.pausedAt !== null) return
    const elapsed = getToastElapsed(cur)
    let targetMs = TOAST_MAX_MS
    if (toastQueue.length > 0) {
      targetMs = elapsed >= TOAST_FADE_START_MS ? TOAST_MAX_MS : TOAST_MIN_MS
    }
    const waitMs = Math.max(0, targetMs - elapsed)
    activeToastTimer = setTimeout(() => {
      activeToastTimer = null
      const live = activeToast
      if (!live || live.pausedAt !== null) return
      const finalElapsed = getToastElapsed(live)
      const wasNatural = finalElapsed >= TOAST_MAX_MS - 100
      exitActiveToast(wasNatural)
    }, waitMs)
  }

  const pauseActiveTimers = () => {
    const now = Date.now()
    if (activeStory && activeStory.pausedAt === null) {
      activeStory.elapsedBeforePause += Math.max(0, now - activeStory.shownAt)
      activeStory.pausedAt = now
    }
    activeStoryTimer = clearTimer(activeStoryTimer)
    storyDequeueTimer = clearTimer(storyDequeueTimer)

    if (activeToast && activeToast.pausedAt === null) {
      activeToast.elapsedBeforePause += Math.max(0, now - activeToast.shownAt)
      activeToast.pausedAt = now
    }
    activeToastTimer = clearTimer(activeToastTimer)
    toastDequeueTimer = clearTimer(toastDequeueTimer)
  }

  const dismissVisibleLabelsForModal = () => {
    activeStoryTimer = clearTimer(activeStoryTimer)
    activeStory = null
    clearStoryFieldsInStore()
    activeToastTimer = clearTimer(activeToastTimer)
    activeToast = null
    if (get().toast !== null) set({ toast: null })
  }

  const resumeOrScheduleAll = () => {
    const s = get()
    if (isBlockedForHud(s)) return
    const now = Date.now()
    if (activeStory && activeStory.pausedAt !== null) {
      activeStory.shownAt = now
      activeStory.pausedAt = null
      scheduleActiveStoryTimer()
    } else if (!activeStory) {
      scheduleNextStoryDequeue()
    }
    if (activeToast && activeToast.pausedAt !== null) {
      activeToast.shownAt = now
      activeToast.pausedAt = null
      scheduleActiveToastTimer()
    } else if (!activeToast) {
      scheduleNextToastDequeue()
    }
  }

  const triggerBriefSweetLoading = (chapter?: ChapterId, durationMs = QUICK_SWEET_LOAD_MS) => {
    quickLoadTimer = clearTimer(quickLoadTimer)
    const payload: string | SweetLoadingMessage =
      chapter === 'stormRoad' ? LIBERTY_PARK_INTERSTITIAL : nextSweetLoadingMessage()
    get().setInterstitial(payload)
    const expectedText = typeof payload === 'string' ? payload : payload.text
    quickLoadTimer = setTimeout(() => {
      quickLoadTimer = null
      if (get().interstitial === expectedText) {
        get().setInterstitial(null)
      }
    }, durationMs)
  }

  return {
  phase: 'boot',
  booted: false,
  loadProgress: 0,
  hasExistingSave: false,

  save: emptySave(),
  sceneEpoch: 0,

  settings: { ...DEFAULT_SETTINGS },
  prompt: null,
  dialogue: null,
  dialogueIndex: 0,
  chapterCard: null,
  toast: null,
  savingIndicator: false,
  cinematic: false,
  cinematicSkippable: false,
  fade: 1,
  narration: null,
  whisper: null,
  interstitial: null,
  interstitialMessage: null,
  endingActive: false,
  endingCallbackReady: false,
  endingCallbackDone: false,

  boot: () => {
    const loaded = loadSave()
    set({
      settings: loadSettings(),
      save: loaded ?? emptySave(),
      hasExistingSave: loaded !== null,
      booted: true,
    })
  },

  setLoadProgress: (v) => set({ loadProgress: Math.max(0, Math.min(1, v)) }),

  newGame: () => {
    const fresh = emptySave()
    visitingMemory = false
    writeSave(fresh)
    resetControlState()
    set((s) => ({
      save: fresh,
      // Out in the storm; the story takes over at the cabin door.
      phase: 'intro',
      sceneEpoch: s.sceneEpoch + 1,
      hasExistingSave: true,
      prompt: null,
      dialogue: null,
      dialogueIndex: 0,
      chapterCard: null,
      toast: null,
      whisper: null,
      endingActive: false,
      endingCallbackReady: false,
      endingCallbackDone: false,
      narration: null,
      interstitial: null,
      interstitialMessage: null,
      cinematic: false,
      cinematicSkippable: false,
      fade: 1,
    }))
  },

  continueGame: () => {
    const loaded = loadSave() ?? emptySave()
    visitingMemory = false
    // A save that finished the game drops back into the parking lot so
    // "Continue" always lands somewhere playable.
    const chapter: ChapterId = loaded.chapter === 'ending' ? 'parkingLot' : loaded.chapter
    const nextPhase: GamePhase = chapter === 'cabin' && !loaded.checkpoint ? 'intro' : 'playing'
    resetControlState()
    set((s) => ({
      save: { ...loaded, chapter },
      // Until she has been indoors once, the walk home starts again.
      phase: nextPhase,
      sceneEpoch: s.sceneEpoch + 1,
      prompt: null,
      dialogue: null,
      dialogueIndex: 0,
      chapterCard: null,
      toast: null,
      whisper: null,
      interstitial: null,
      interstitialMessage: null,
      endingActive: false,
      endingCallbackReady: false,
      endingCallbackDone: false,
      narration: null,
      cinematic: false,
      cinematicSkippable: false,
    }))
    if (nextPhase === 'playing') {
      const card = CHAPTER_TITLES[chapter]
      if (card && card.title) {
        triggerBriefSweetLoading(chapter)
        get().showChapterCard(card.title, card.subtitle)
      }
    }
  },

  replayEnding: () => {
    const current = get().save
    if (!current.endingComplete) return

    visitingMemory = false
    const replaySave: SaveData = {
      ...current,
      chapter: 'parkingLot',
      checkpoint: null,
    }
    writeSave(replaySave)
    resetControlState()
    set((s) => ({
      save: replaySave,
      phase: 'playing',
      sceneEpoch: s.sceneEpoch + 1,
      hasExistingSave: true,
      prompt: null,
      dialogue: null,
      dialogueIndex: 0,
      chapterCard: null,
      toast: null,
      endingActive: false,
      endingCallbackReady: false,
      endingCallbackDone: false,
      narration: null,
      whisper: null,
      interstitial: null,
      interstitialMessage: null,
      cinematic: false,
      cinematicSkippable: false,
    }))
  },

  openParkingLotMemory: () => {
    const current = get().save
    resetControlState()
    visitingMemory = true
    set((s) => ({
      save: {
        ...current,
        chapter: 'parkingLot',
        checkpoint: null,
      },
      phase: 'playing',
      sceneEpoch: s.sceneEpoch + 1,
      prompt: null,
      dialogue: null,
      dialogueIndex: 0,
      chapterCard: null,
      toast: null,
      endingActive: false,
      endingCallbackReady: false,
      endingCallbackDone: false,
      narration: null,
      whisper: null,
      interstitial: null,
      interstitialMessage: null,
      cinematic: false,
      cinematicSkippable: false,
      fade: 0,
    }))
  },

  openAfterRainMemory: () => {
    const current = get().save
    resetControlState()
    visitingMemory = true
    set((s) => ({
      save: {
        ...current,
        chapter: 'afterRain',
        checkpoint: null,
      },
      phase: 'playing',
      sceneEpoch: s.sceneEpoch + 1,
      prompt: null,
      dialogue: null,
      dialogueIndex: 0,
      chapterCard: null,
      toast: null,
      endingActive: false,
      endingCallbackReady: false,
      endingCallbackDone: false,
      narration: null,
      whisper: null,
      interstitial: null,
      interstitialMessage: null,
      cinematic: false,
      cinematicSkippable: false,
      fade: 0,
    }))
  },
  openSignalDecayMemory: () => {
    const current = get().save
    resetControlState()
    visitingMemory = true
    set((s) => ({
      save: {
        ...current,
        chapter: 'signalDecay',
        checkpoint: null,
      },
      phase: 'playing',
      sceneEpoch: s.sceneEpoch + 1,
      prompt: null,
      dialogue: null,
      dialogueIndex: 0,
      chapterCard: null,
      toast: null,
      endingActive: false,
      endingCallbackReady: false,
      endingCallbackDone: false,
      narration: null,
      whisper: null,
      interstitial: null,
      interstitialMessage: null,
      cinematic: false,
      cinematicSkippable: false,
      fade: 0,
    }))
  },

  goToTitle: () => {
    const wasMemory = visitingMemory
    visitingMemory = false
    resetControlState()
    const restoredSave = wasMemory ? (loadSave() ?? emptySave()) : null
    set((s) => ({
      ...(restoredSave ? { save: restoredSave } : {}),
      phase: 'title',
      hasExistingSave: hasSave(),
      prompt: null,
      dialogue: null,
      dialogueIndex: 0,
      toast: null,
      whisper: null,
      endingActive: false,
      endingCallbackReady: false,
      endingCallbackDone: false,
      narration: null,
      interstitial: null,
      interstitialMessage: null,
      cinematic: false,
      cinematicSkippable: false,
      chapterCard: null,
      sceneEpoch: s.sceneEpoch + 1,
    }))
  },

  setPhase: (p) => {
    const prev = get().phase
    set({ phase: p })
    if (p === 'paused' || p === 'journal') {
      pauseActiveTimers()
    } else if (p === 'playing' && prev !== 'playing') {
      resumeOrScheduleAll()
    } else if (p === 'title' || p === 'boot' || p === 'credits') {
      clearAllQueuedLabels()
      set({
        prompt: null,
        dialogue: null,
        dialogueIndex: 0,
        chapterCard: null,
        narration: null,
        whisper: null,
        toast: null,
        interstitial: null,
        interstitialMessage: null,
      })
    }
  },

  togglePause: () => {
    const { phase } = get()
    if (phase === 'playing') {
      set({ phase: 'paused', prompt: null })
      pauseActiveTimers()
    } else if (phase === 'paused' || phase === 'journal') {
      set({ phase: 'playing' })
      resumeOrScheduleAll()
    }
  },

  toggleJournal: () => {
    const { phase } = get()
    if (phase === 'playing') {
      set({ phase: 'journal', prompt: null })
      pauseActiveTimers()
    } else if (phase === 'journal') {
      set({ phase: 'playing' })
      resumeOrScheduleAll()
    }
  },

  setChapter: (chapter, opts) => {
    visitingMemory = false
    clearAllQueuedLabels()
    set((s) => ({
      save: { ...s.save, chapter, checkpoint: null },
      sceneEpoch: s.sceneEpoch + 1,
      prompt: null,
      dialogue: null,
      dialogueIndex: 0,
      chapterCard: null,
      narration: null,
      whisper: null,
      toast: null,
      ...(transitioning ? {} : { interstitial: null, interstitialMessage: null }),
    }))
    get().persist()
    if (!opts?.silent) {
      const card = CHAPTER_TITLES[chapter]
      if (card && card.title) {
        if (!transitioning) triggerBriefSweetLoading(chapter)
        get().showChapterCard(card.title, card.subtitle)
      }
    }
  },

  setCheckpoint: (position, facing) => {
    set((s) => ({
      save: { ...s.save, checkpoint: { chapter: s.save.chapter, position, facing } },
    }))
  },

  collectMemory: (id) => {
    const { save } = get()
    if (save.memories.includes(id)) return
    set({
      save: {
        ...save,
        memories: [...save.memories, id],
        journalPages: save.journalPages.includes(id)
          ? save.journalPages
          : [...save.journalPages, id],
      },
    })
    get().persist()
  },

  completeTownTask: (id) => {
    const { save } = get()
    if (save.townTasks.includes(id)) return
    set({ save: { ...save, townTasks: [...save.townTasks, id] } })
    get().persist()
  },

  completeConstellation: (id) => {
    const { save } = get()
    if (save.constellations.includes(id)) return
    set({ save: { ...save, constellations: [...save.constellations, id] } })
    get().persist()
  },

  markReachedParkingLot: () => {
    const { save } = get()
    if (save.reachedParkingLot) return
    set({ save: { ...save, reachedParkingLot: true } })
    get().persist()
  },

  markEndingComplete: () => {
    set((s) => ({ save: { ...s.save, endingComplete: true } }))
    get().persist()
  },

  resetProgress: () => {
    visitingMemory = false
    clearSave()
    resetControlState()
    set({
      save: emptySave(),
      hasExistingSave: false,
      endingActive: false,
      endingCallbackReady: false,
      endingCallbackDone: false,
      prompt: null,
      dialogue: null,
      dialogueIndex: 0,
      chapterCard: null,
      toast: null,
      narration: null,
      whisper: null,
      interstitial: null,
      interstitialMessage: null,
      cinematic: false,
      cinematicSkippable: false,
    })
  },

  recoverControl: () => {
    resetControlState()
    set({
      prompt: null,
      cinematic: false,
      cinematicSkippable: false,
      chapterCard: null,
      toast: null,
      narration: null,
      whisper: null,
      interstitial: null,
      interstitialMessage: null,
      fade: 0,
    })
  },

  addPlayTime: (seconds) =>
    set((s) => ({ save: { ...s.save, playedSeconds: s.save.playedSeconds + seconds } })),

  setPrompt: (p) => {
    const cur = get().prompt
    // Avoid a re-render when nothing meaningful changed.
    if (!p && !cur) return
    if (p && cur && p.verb === cur.verb && p.label === cur.label && p.hold === cur.hold) return
    set({ prompt: p })
  },

  startDialogue: (lines) => {
    if (!lines.length) return
    if (!get().dialogue) dismissVisibleLabelsForModal()
    set({ dialogue: lines, dialogueIndex: 0, prompt: null })
    pauseActiveTimers()
  },

  advanceDialogue: () => {
    const { dialogue, dialogueIndex } = get()
    if (!dialogue) return
    if (dialogueIndex + 1 >= dialogue.length) {
      set({ dialogue: null, dialogueIndex: 0 })
      const now = Date.now()
      storyCooldownUntil = Math.max(storyCooldownUntil, now + STORY_BREATH_GAP_MS)
      toastCooldownUntil = Math.max(toastCooldownUntil, now + TOAST_BREATH_GAP_MS)
      resumeOrScheduleAll()
    } else {
      set({ dialogueIndex: dialogueIndex + 1 })
    }
  },

  endDialogue: () => {
    if (!get().dialogue) return
    set({ dialogue: null, dialogueIndex: 0 })
    const now = Date.now()
    storyCooldownUntil = Math.max(storyCooldownUntil, now + STORY_BREATH_GAP_MS)
    toastCooldownUntil = Math.max(toastCooldownUntil, now + TOAST_BREATH_GAP_MS)
    resumeOrScheduleAll()
  },

  showChapterCard: (title, subtitle) => {
    enqueueOrShowStory({
      kind: 'chapterCard',
      title,
      subtitle,
      priority: STORY_DWELL.chapterCard.priority,
      minMs: STORY_DWELL.chapterCard.minMs,
      fadeStartMs: STORY_DWELL.chapterCard.fadeStartMs,
      maxMs: STORY_DWELL.chapterCard.maxMs,
    })
  },

  clearChapterCard: () => {
    storyQueue = storyQueue.filter((item) => item.kind !== 'chapterCard')
    if (activeStory?.spec.kind === 'chapterCard') {
      const wasNatural = getStoryElapsed(activeStory) >= activeStory.spec.maxMs - 100
      exitActiveStory(wasNatural)
      return
    }
    if (get().chapterCard) set({ chapterCard: null })
  },

  showToast: (text) => {
    if (activeToast?.text === text || toastQueue.includes(text)) return
    const s = get()
    if (!activeToast && s.toast === null && !isBlockedForHud(s) && Date.now() >= toastCooldownUntil) {
      presentToast(text)
      return
    }
    if (toastQueue.length >= MAX_TOAST_QUEUE) toastQueue.shift()
    toastQueue.push(text)
    if (activeToast) scheduleActiveToastTimer()
    else scheduleNextToastDequeue()
  },

  clearToast: () => {
    if (activeToast) {
      const wasNatural = getToastElapsed(activeToast) >= TOAST_MAX_MS - 100
      exitActiveToast(wasNatural)
      return
    }
    if (get().toast) set({ toast: null })
  },

  setNarration: (text) => {
    if (text === null) {
      if (activeStory?.spec.kind === 'narration') {
        const elapsed = getStoryElapsed(activeStory)
        if (!activeStory.wasQueued || elapsed >= activeStory.spec.minMs) {
          exitActiveStory(false)
        } else {
          activeStory.pendingClear = true
          scheduleActiveStoryTimer()
        }
        return
      }
      const now = Date.now()
      storyQueue = storyQueue.flatMap<StorySpec>((item) => {
        if (item.kind !== 'narration') return [item]
        if (now - item.enqueuedAt < 3000) return []
        return [{ ...item, pendingClear: true }]
      })
      if (activeStory) scheduleActiveStoryTimer()
      if (get().narration !== null) set({ narration: null })
      return
    }
    enqueueOrShowStory({
      kind: 'narration',
      text,
      priority: STORY_DWELL.narration.priority,
      minMs: STORY_DWELL.narration.minMs,
      fadeStartMs: STORY_DWELL.narration.fadeStartMs,
      maxMs: STORY_DWELL.narration.maxMs,
      enqueuedAt: Date.now(),
    })
  },

  showWhisper: (text, kind) => {
    const dwell = STORY_DWELL[kind]
    enqueueOrShowStory({
      kind: 'whisper',
      text,
      whisperKind: kind,
      priority: dwell.priority,
      minMs: dwell.minMs,
      fadeStartMs: dwell.fadeStartMs,
      maxMs: dwell.maxMs,
    })
  },

  clearWhisper: () => {
    if (activeStory?.spec.kind === 'whisper') {
      const wasNatural = getStoryElapsed(activeStory) >= activeStory.spec.maxMs - 100
      exitActiveStory(wasNatural)
      return
    }
    if (get().whisper) set({ whisper: null })
  },

  setInterstitial: (text) => {
    if (text !== null) {
      dismissVisibleLabelsForModal()
      const msg =
        typeof text === 'string'
          ? (SWEET_LOADING_MESSAGES.find((m) => m.text === text) ?? null)
          : text
      set({
        interstitial: typeof text === 'string' ? text : text.text,
        interstitialMessage: msg,
      })
      pauseActiveTimers()
      return
    }
    quickLoadTimer = clearTimer(quickLoadTimer)
    if (get().interstitial === null && get().interstitialMessage === null) return
    set({ interstitial: null, interstitialMessage: null })
    const now = Date.now()
    storyCooldownUntil = Math.max(storyCooldownUntil, now + STORY_BREATH_GAP_MS)
    toastCooldownUntil = Math.max(toastCooldownUntil, now + TOAST_BREATH_GAP_MS)
    resumeOrScheduleAll()
  },

  transitionToChapter: (
    chapter,
    line,
    options = { mode: 'interstitial' },
  ) => {
    // Guard against a second call while one is already running (a trigger that
    // fires twice must not queue two chapter changes).
    if (transitioning) return
    transitioning = true

    const s = get()
    s.setPrompt(null)
    s.endDialogue()
    clearAllQueuedLabels()
    set({ chapterCard: null, narration: null, whisper: null, toast: null })
    runtime.holdControl('transition', true)

    // Fade down over time. Setting opacity straight to 1 made every chapter exit
    // a one-frame teleport before the prose card appeared.
    const fadeSteps = 24
    transitionTimers = Array.from({ length: fadeSteps }, (_, i) =>
      setTimeout(
        () => useGame.getState().setFade((i + 1) / fadeSteps),
        ((i + 1) / fadeSteps) * FADE_OUT_MS,
      ),
    )

    if (options.mode === 'dissolve') {
      // Used where geography is continuous: the woodland road already reveals
      // the JEWEL sign, then this brief dissolve changes only scene ownership.
      transitionTimers.push(
        setTimeout(() => {
          useGame.getState().setChapter(chapter, { silent: true })
        }, FADE_OUT_MS),
        setTimeout(() => {
          runtime.holdControl('transition', false)
          transitioning = false
          transitionTimers = []
        }, FADE_OUT_MS + SCENE_FADE_IN_MS + 80),
      )
      return
    }

    const cardLine =
      chapter === 'stormRoad' ? LIBERTY_PARK_INTERSTITIAL : (line ?? nextSweetLoadingMessage())
    transitionTimers.push(
      // Hold the card.
      setTimeout(() => {
        useGame.getState().setInterstitial(cardLine)
      }, FADE_OUT_MS),
      // Swap the chapter behind the card, then clear it.
      setTimeout(() => {
        useGame.getState().setChapter(chapter, { silent: false })
      }, FADE_OUT_MS + INTERSTITIAL_MS - 400),
      setTimeout(() => {
        useGame.getState().setInterstitial(null)
        runtime.holdControl('transition', false)
        transitioning = false
        transitionTimers = []
      }, FADE_OUT_MS + INTERSTITIAL_MS),
    )
  },

  setCinematic: (v) => set({ cinematic: v, cinematicSkippable: v ? false : false, prompt: null }),
  setCinematicSkippable: (v) => set({ cinematicSkippable: v }),
  setFade: (v) => set({ fade: Math.max(0, Math.min(1, v)) }),
  setEndingActive: (v) => {
    if (v) {
      dismissVisibleLabelsForModal()
      pauseActiveTimers()
    }
    set({
      endingActive: v,
      endingCallbackReady: false,
      endingCallbackDone: false,
    })
    if (!v) {
      const now = Date.now()
      storyCooldownUntil = Math.max(storyCooldownUntil, now + STORY_BREATH_GAP_MS)
      toastCooldownUntil = Math.max(toastCooldownUntil, now + TOAST_BREATH_GAP_MS)
      resumeOrScheduleAll()
    }
  },
  setEndingCallbackReady: (v) => set({ endingCallbackReady: v }),
  setEndingCallbackDone: (v) => set({ endingCallbackDone: v }),

  setHudBlocker: (key, active) => {
    const had = hudBlockers.has(key)
    if (had === active) return
    const wasEmpty = hudBlockers.size === 0
    if (active) {
      hudBlockers.add(key)
      if (wasEmpty) {
        dismissVisibleLabelsForModal()
        pauseActiveTimers()
      }
    } else {
      hudBlockers.delete(key)
      if (hudBlockers.size === 0) {
        const now = Date.now()
        storyCooldownUntil = Math.max(storyCooldownUntil, now + STORY_BREATH_GAP_MS)
        toastCooldownUntil = Math.max(toastCooldownUntil, now + TOAST_BREATH_GAP_MS)
        resumeOrScheduleAll()
      }
    }
  },

  updateSettings: (patch) => {
    const next = { ...get().settings, ...patch }
    set({ settings: next })
    writeSettings(next)
  },

  resetSettings: () => {
    set({ settings: { ...DEFAULT_SETTINGS } })
    writeSettings({ ...DEFAULT_SETTINGS })
  },

  persist: () => {
    if (visitingMemory) return
    writeSave(get().save)
    set({ savingIndicator: true, hasExistingSave: true })
    if (saveIndicatorTimer) clearTimeout(saveIndicatorTimer)
    saveIndicatorTimer = setTimeout(() => useGame.setState({ savingIndicator: false }), 1400)
  },
}})

/** Non-reactive read, for use inside useFrame where subscribing would be wasteful. */
export const gameState = () => useGame.getState()
