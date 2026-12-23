import type { Settings } from '../../types'

/**
 * Layered audio engine.
 *
 * The game ships with no audio files, so every sound here is synthesised at
 * runtime through Web Audio: filtered noise beds for wind/stream/traffic, soft
 * oscillator pads for the music, and short shaped bursts for one-shots. It is
 * deliberately quiet and sparse rather than a wall of synth tones.
 *
 * Dropping a real file into `public/audio/...` overrides the generated version
 * for that slot — see `FILE_SLOTS` and PERSONALIZE.md. Missing files are not an
 * error; the generator simply keeps playing.
 */

type AmbienceId =
  | 'cabin'
  | 'bedroom'
  | 'cottage'
  | 'town'
  | 'stormRoad'
  | 'afterRain'
  | 'signalDecay'
  | 'forest'
  | 'water'
  | 'mountain'
  | 'transition'
  | 'parkingLot'
  | 'car'
  | 'none'

type MusicId =
  | 'title'
  | 'cottage'
  | 'town'
  | 'stormRoad'
  | 'afterRain'
  | 'signalDecay'
  | 'forest'
  | 'crossing'
  | 'mountain'
  | 'stars'
  | 'transition'
  | 'lot'
  | 'ending'
  | 'none'

export interface TrafficPassOptions {
  /** -1 = right-to-left, 1 = left-to-right. */
  direction?: -1 | 1
  /** Normalized listener distance. 0 is close; 1 is far. */
  distance?: number
  /** Relative vehicle speed. 1 is an ordinary city-road pass. */
  speed?: number
}

/** Optional file overrides. Drop a file at the path and it takes over that slot. */
const FILE_SLOTS: Record<string, string> = {
  'music:title': '/audio/music/title.mp3',
  'music:cottage': '/audio/music/cottage.mp3',
  'music:town': '/audio/music/town.mp3',
  'music:stormRoad': '/audio/music/storm-road.mp3',
  'music:afterRain': '/audio/music/after-rain.mp3',
  'music:signalDecay': '/audio/music/signal-decay.mp3',
  'music:forest': '/audio/music/forest.mp3',
  'music:crossing': '/audio/music/crossing.mp3',
  'music:mountain': '/audio/music/mountain.mp3',
  'music:stars': '/audio/music/stars.mp3',
  'music:transition': '/audio/music/transition.mp3',
  'music:lot': '/audio/music/parking-lot.mp3',
  'music:ending': '/audio/music/ending.mp3',
  'ambience:bedroom': '/audio/ambience/bedroom.mp3',
  'ambience:cottage': '/audio/ambience/cottage.mp3',
  'ambience:town': '/audio/ambience/town.mp3',
  'ambience:stormRoad': '/audio/ambience/storm-road.mp3',
  'ambience:afterRain': '/audio/ambience/after-rain.mp3',
  'ambience:signalDecay': '/audio/ambience/signal-decay.mp3',
  'ambience:forest': '/audio/ambience/forest.mp3',
  'ambience:water': '/audio/ambience/water.mp3',
  'ambience:mountain': '/audio/ambience/mountain.mp3',
  'ambience:transition': '/audio/ambience/transition.mp3',
  'ambience:parkingLot': '/audio/ambience/parking-lot.mp3',
  'ambience:car': '/audio/ambience/car.mp3',
}

const SEMITONE = Math.pow(2, 1 / 12)
const note = (midi: number) => 440 * Math.pow(SEMITONE, midi - 69)

type Motif = [number | null, number][]

/**
 * The layer that makes a biome sound like itself. The pads and motifs carry the
 * tune from chapter to chapter; this is the air around it, and no two chapters
 * use the same one.
 */
type MusicTexture =
  | 'none'
  | 'hearth'
  | 'pluck'
  | 'rain'
  | 'breath'
  | 'drip'
  | 'wind'
  | 'bell'
  | 'seam'
  | 'hum'
  | 'chime'
  | 'returnChime'
  | 'nocturne'
  | 'bitcrush'

interface MusicTheme {
  /** MIDI root. */
  root: number
  /** Chord voicings as semitone offsets from root. */
  chords: number[][]
  /** Seconds per chord. */
  chordTime: number
  /** Melody as [semitone offset, beats] pairs; null = rest. */
  motif: Motif
  /** Seconds per beat for the motif. */
  beat: number
  /** How often the motif plays, in chords. 0 = never. */
  motifEvery: number
  padGain: number
  motifGain: number
  bassGain: number
  /** Oscillator colour. */
  padType: OscillatorType
  motifType: OscillatorType
  detune: number
  /**
   * Pad lowpass corner, in Hz. The single biggest reason two chapters built
   * from the same oscillators do not sound alike: a closed room, an open
   * street and a night sky are mostly a question of how much top is left on.
   */
  cutoff: number
  texture: MusicTexture
  textureGain: number
  /**
   * The chapter this one is a remix of. Its motif is thinned out and played
   * slow and low underneath, so every chapter half-remembers the one before it
   * instead of starting a new piece. null seeds a lineage.
   */
  carry: Exclude<MusicId, 'none'> | null
  carryGain: number
}

/**
 * The two motifs the whole score is built from:
 * the Cheetah figure (rising, moving) and the Peach figure (falling, settling).
 * Every chapter theme is one of them, re-harmonised.
 */
const CHEETAH_MOTIF: Motif = [
  [0, 1], [7, 1], [9, 2], [7, 1], [4, 3], [null, 2],
]
const PEACH_MOTIF: Motif = [
  [12, 2], [9, 1], [7, 2], [4, 1], [5, 2], [4, 3], [null, 2],
]

/**
 * Motif transforms. Later chapters are written as one of these applied to an
 * earlier chapter's line, so the score keeps reworking its own material.
 *
 * Only pitch-preserving operations live here — reversing, stretching, thinning,
 * octave shifts. A derived line therefore sits against its chords exactly as
 * consonantly as the line it came from, which is what makes deriving one tune
 * from another safe to do in code rather than by ear.
 */
const retrograde = (m: Motif): Motif => [...m].reverse()
const augment = (m: Motif, factor: number): Motif =>
  m.map(([s, b]): [number | null, number] => [s, b * factor])
const octave = (m: Motif, n: number): Motif =>
  m.map(([s, b]): [number | null, number] => [s == null ? null : s + n * 12, b])
/** Keeps every other sounding note; the rest become rests of the same length. */
const thin = (m: Motif): Motif => {
  let heard = 0
  return m.map(([s, b]): [number | null, number] =>
    s == null ? [null, b] : [heard++ % 2 === 0 ? s : null, b],
  )
}
const fragment = (m: Motif, n: number): Motif => m.slice(0, n)

/**
 * Chapter-specific figures, so no two biomes play the same tune. Each is still
 * drawn from the same slow, gentle language as the two core motifs — long
 * notes, frequent rests, stepwise motion — so the score stays one ethereal
 * piece rather than becoming a medley.
 */
// Home — small and circular, never leaving the tonic for long.
const HOME_MOTIF: Motif = [
  [4, 2], [2, 1], [0, 3], [null, 1], [-3, 2], [0, 2], [null, 3],
]
// Storm Road — a minor-leaning descent that pauses in the rain, never quite resolving home.
const STORM_MOTIF: Motif = [
  [7, 2], [5, 1], [3, 3], [null, 2], [2, 2], [0, 3], [null, 3],
]
// After the rain — sparse and hushed, a few high notes with long silences between.
const AFTER_RAIN_MOTIF: Motif = [[3, 2], [7, 2], [10, 3], [null, 2], [7, 2], [5, 1], [4, 4], [null, 3]]
// Signal Decay — a halting, quantized figure: notes that almost resolve, then drop out like lost packets.
const SIGNAL_DECAY_MOTIF: Motif = [[0, 1], [7, 1], [3, 2], [null, 1], [10, 2], [7, 1], [2, 3], [null, 3]]
// Forest — a wandering line that keeps drifting a step further out.
const WANDER_MOTIF: Motif = [
  [0, 2], [2, 1], [3, 2], [7, 1], [5, 3], [2, 2], [null, 3],
]
// Crossing — suspended, two notes held apart like a held breath.
const HOLD_MOTIF: Motif = [
  [7, 3], [null, 1], [9, 2], [7, 4], [4, 2], [null, 3],
]
// Mountain — the crossing figure heard backwards and a shade quicker: the same
// held breath, now climbing instead of waiting.
const CLIMB_MOTIF: Motif = augment(retrograde(HOLD_MOTIF), 0.85)
// Stars — sparse high points, counted one at a time.
const STAR_MOTIF: Motif = [
  [12, 3], [null, 2], [16, 2], [null, 2], [11, 3], [null, 4],
]
// Road — the long straight one, the only figure that actually goes somewhere.
const ROAD_MOTIF: Motif = [
  [0, 2], [4, 1], [7, 2], [12, 3], [11, 1], [7, 4], [null, 2],
]
// Lot — the road tune worn down to its first three notes and stretched out,
// the way a drive sounds once you have already arrived.
const LOT_MOTIF: Motif = fragment(augment(ROAD_MOTIF, 1.4), 3)
// Ending — the Peach figure resolving downward, finally landing on the tonic.
const RETURN_MOTIF: Motif = [
  [12, 2], [11, 1], [7, 2], [4, 2], [2, 1], [0, 4], [null, 3],
]

/**
 * One theme per biome. Read the `carry` column top to bottom and it is a single
 * piece being rewritten as she travels: the menu tune follows her into the
 * bedroom, the bedroom tune follows her into town, and so on down the road —
 * until the ending reaches back past all of it to the cottage she started in.
 */
export const THEMES: Record<Exclude<MusicId, 'none'>, MusicTheme> = {
  title: {
    root: 53, chords: [[0, 4, 7, 11], [-3, 2, 5, 9], [-5, 0, 4, 7], [2, 5, 9, 12]],
    chordTime: 7, motif: PEACH_MOTIF, beat: 0.62, motifEvery: 2,
    padGain: 0.1, motifGain: 0.055, bassGain: 0.05, padType: 'triangle', motifType: 'sine', detune: 5,
    cutoff: 1800, texture: 'none', textureGain: 0, carry: null, carryGain: 0,
  },
  // A closed room at night: the top rolled off, a low pulse under everything.
  cottage: {
    root: 53, chords: [[0, 4, 7, 11], [-5, 0, 4, 9], [-3, 2, 5, 9], [-1, 4, 7, 11]],
    chordTime: 8, motif: HOME_MOTIF, beat: 0.66, motifEvery: 2,
    padGain: 0.095, motifGain: 0.05, bassGain: 0.045, padType: 'triangle', motifType: 'sine', detune: 4,
    cutoff: 1250, texture: 'hearth', textureGain: 0.05, carry: 'title', carryGain: 0.026,
  },
  // Daylight and errands: the brightest, busiest mix in the game.
  town: {
    root: 55, chords: [[0, 4, 7], [5, 9, 12], [-3, 2, 7], [-5, 0, 4]],
    chordTime: 5.5, motif: CHEETAH_MOTIF, beat: 0.42, motifEvery: 1,
    padGain: 0.085, motifGain: 0.065, bassGain: 0.05, padType: 'triangle', motifType: 'triangle', detune: 7,
    cutoff: 2700, texture: 'pluck', textureGain: 0.034, carry: 'cottage', carryGain: 0.022,
  },
  // Lombard in the rain: muted minor pads and wet patter carrying an echo of the park.
  stormRoad: {
    root: 48, chords: [[0, 3, 7, 10], [-4, 0, 3, 7], [-5, 0, 2, 7], [-2, 3, 7, 10]],
    chordTime: 10.5, motif: STORM_MOTIF, beat: 0.84, motifEvery: 2,
    padGain: 0.092, motifGain: 0.044, bassGain: 0.048, padType: 'sine', motifType: 'sine', detune: 5,
    cutoff: 910, texture: 'rain', textureGain: 0.032, carry: 'town', carryGain: 0.022,
  },
  // 4:12 a.m.: the storm's own chords, slower and softer, with the rain gone out of them.
  afterRain: {
    root: 50, chords: [[0, 3, 7, 10], [-4, 0, 3, 7], [-2, 3, 5, 10], [-5, 2, 7, 11]],
    chordTime: 11, motif: AFTER_RAIN_MOTIF, beat: 0.88, motifEvery: 2,
    padGain: 0.1, motifGain: 0.046, bassGain: 0.05, padType: 'sine', motifType: 'sine', detune: 5,
    cutoff: 1120, texture: 'nocturne', textureGain: 0.028, carry: 'stormRoad', carryGain: 0.023,
  },
  // Inside the memory buffer: the same minor chords, quantized and glitching, with a bitcrushed edge.
  signalDecay: {
    root: 46, chords: [[0, 3, 7, 10], [-2, 3, 5, 10], [-4, 0, 3, 7], [-5, 2, 7, 11]],
    chordTime: 9.5, motif: SIGNAL_DECAY_MOTIF, beat: 0.62, motifEvery: 2,
    padGain: 0.09, motifGain: 0.05, bassGain: 0.052, padType: 'triangle', motifType: 'sine', detune: 9,
    cutoff: 1580, texture: 'bitcrush', textureGain: 0.031, carry: 'stormRoad', carryGain: 0.024,
  },
  forest: {
    root: 50, chords: [[0, 3, 7, 10], [-2, 3, 5, 10], [-4, 0, 3, 7], [-5, 2, 7, 11]],
    chordTime: 9, motif: WANDER_MOTIF, beat: 0.75, motifEvery: 2,
    padGain: 0.105, motifGain: 0.05, bassGain: 0.055, padType: 'sine', motifType: 'sine', detune: 6,
    cutoff: 1450, texture: 'breath', textureGain: 0.024, carry: 'town', carryGain: 0.024,
  },
  crossing: {
    root: 48, chords: [[0, 4, 7, 11], [-3, 2, 5, 9], [-5, 0, 4, 9]],
    chordTime: 11, motif: HOLD_MOTIF, beat: 0.9, motifEvery: 2,
    padGain: 0.1, motifGain: 0.045, bassGain: 0.05, padType: 'sine', motifType: 'sine', detune: 4,
    cutoff: 1000, texture: 'drip', textureGain: 0.038, carry: 'forest', carryGain: 0.024,
  },
  mountain: {
    root: 45, chords: [[0, 7, 12, 16], [-3, 4, 9, 14], [-5, 2, 7, 11], [0, 5, 9, 12]],
    chordTime: 10, motif: CLIMB_MOTIF, beat: 0.8, motifEvery: 2,
    padGain: 0.11, motifGain: 0.05, bassGain: 0.06, padType: 'sawtooth', motifType: 'sine', detune: 8,
    cutoff: 1950, texture: 'wind', textureGain: 0.03, carry: 'crossing', carryGain: 0.022,
  },
  // The one place with nothing overhead: everything opens up.
  stars: {
    root: 45, chords: [[0, 7, 12, 16, 19], [-3, 4, 11, 14, 18], [-5, 2, 9, 12, 16]],
    chordTime: 12, motif: STAR_MOTIF, beat: 0.95, motifEvery: 1,
    padGain: 0.12, motifGain: 0.06, bassGain: 0.05, padType: 'sine', motifType: 'sine', detune: 10,
    cutoff: 3400, texture: 'bell', textureGain: 0.042, carry: 'mountain', carryGain: 0.02,
  },
  // Stripped back to a drone and the seams in the asphalt.
  transition: {
    root: 45, chords: [[0, 7, 12], [-3, 4, 9], [-5, 0, 7]],
    chordTime: 13, motif: ROAD_MOTIF, beat: 1.0, motifEvery: 0,
    padGain: 0.075, motifGain: 0.03, bassGain: 0.04, padType: 'sine', motifType: 'sine', detune: 3,
    cutoff: 820, texture: 'seam', textureGain: 0.05, carry: 'stars', carryGain: 0.024,
  },
  lot: {
    root: 45, chords: [[0, 7], [-3, 4]],
    chordTime: 13.5, motif: LOT_MOTIF, beat: 1.18, motifEvery: 0,
    padGain: 0.05, motifGain: 0.03, bassGain: 0.03, padType: 'sine', motifType: 'sine', detune: 18,
    cutoff: 880, texture: 'chime', textureGain: 0.024, carry: 'transition', carryGain: 0.02,
  },
  // Not the road's music resolving — the cottage's, come all this way to meet her.
  ending: {
    root: 53, chords: [[0, 4, 7, 11], [-5, 0, 4, 9], [-3, 2, 5, 9], [-1, 4, 7, 12]],
    chordTime: 9, motif: RETURN_MOTIF, beat: 0.7, motifEvery: 1,
    padGain: 0.12, motifGain: 0.07, bassGain: 0.06, padType: 'triangle', motifType: 'sine', detune: 5,
    cutoff: 2300, texture: 'returnChime', textureGain: 0.04, carry: 'cottage', carryGain: 0.03,
  },
}

interface Layer {
  gain: GainNode
  source?: AudioBufferSourceNode
  stop: () => void
}

export interface OptionalPlaybackOptions {
  /** Called only when this keyed playback ends while it is still current. */
  onEnded?: () => void
  /**
   * Voices the track as if it plays from a physical source in the world (a
   * car radio): a lowpass + level chain sits between the layer and its bus,
   * driven afterwards via `setOptionalProximity`. Starts fully muffled.
   */
  radio?: boolean
  /** Loop the track for as long as it stays current, rather than playing once. */
  loop?: boolean
  /**
   * Voices the track as a slowed, fragile, breaking mechanical music box
   * (0.75x pitch/tempo, wow/flutter warble, spring-slip stumbles, metallic
   * tine EQ, and subtle mechanical gear/dust crackle).
   */
  brokenMusicBox?: boolean
}

export type CueKind =
  | 'memory'
  | 'ui'
  | 'uiConfirm'
  | 'uiBack'
  | 'journal'
  | 'chime'
  | 'bell'
  | 'water'
  | 'doorOpen'
  | 'doorCreak'
  | 'doorClose'
  | 'carDoor'
  | 'fireCrackle'
  | 'bookPickup'
  | 'swingCreak'
  | 'heartbeat'
  | 'constellation'
  | 'reveal'
  | 'pet'
  | 'bloom'
  | 'bark'
  | 'purr'
  | 'slice'
  | 'lever'
  | 'pop'
  | 'spread'
  | 'shake'
  | 'crunch'
  | 'plate'

export interface AudioDebugSnapshot {
  contextState: AudioContextState | 'uninitialized'
  currentAmbience: AmbienceId
  currentMusic: MusicId
  activeOptionalKeys: string[]
  pendingOptionalKeys: string[]
  optionalStartCounts: Record<string, number>
  brokenMusicBoxKeys?: string[]
  optionalPlaybackRates?: Record<string, number>
}

interface RadioChain {
  filter: BiquadFilterNode
  gain: GainNode
  reverbSend: GainNode
  brokenMusicBox: boolean
  extraNodes?: AudioNode[]
  stopModulation?: () => void
}

class AudioEngine {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private musicBus: GainNode | null = null
  /** Generated/file-override score only; personal media bypasses this fader. */
  private scoreBus: GainNode | null = null
  private ambienceBus: GainNode | null = null
  private sfxBus: GainNode | null = null
  private reverb: ConvolverNode | null = null
  private reverbSend: GainNode | null = null
  private noiseBuffer: AudioBuffer | null = null
  private crackleBuffer: AudioBuffer | null = null
  private vocalFryMachineCurve: Float32Array<ArrayBuffer> | null = null

  private currentAmbience: AmbienceId = 'none'
  private currentMusic: MusicId = 'none'
  private ambienceLayer: Layer | null = null
  private musicLayer: Layer | null = null

  private settings: Settings | null = null
  private muted = false
  private started = false
  /** True once the browser has allowed the AudioContext to reach 'running'. */
  private everRunning = false
  private ambienceToken = 0
  private musicToken = 0
  private stepParity = 0
  private fileCache = new Map<string, AudioBuffer | null>()
  /** Decoded personal recordings are shared between preload and playback. */
  private optionalFileCache = new Map<string, Promise<AudioBuffer | null>>()
  /** Keyed personal tracks are deduplicated and stopped on title return. */
  private optionalLayers = new Map<string, Layer>()
  private optionalInFlight = new Map<string, Promise<boolean>>()
  private optionalEndListeners = new Map<string, Set<() => void>>()
  private optionalStartCounts = new Map<string, number>()
  /** Per-key generation counter incremented on stopOptional/stopAll to prevent stale fetch/decode leaks. */
  private optionalGen = new Map<string, number>()
  /** Car-radio voicing chains inserted between a keyed layer and its bus. */
  private radioChains = new Map<string, RadioChain>()
  /** Last requested 0..1 proximity per key; applied when the chain exists. */
  private radioProximity = new Map<string, number>()
  /** Invalidates fetch/decode work that outlives a return to the title. */
  private playbackGeneration = 0
  /** Shared-noise traffic voices are capped so clustered visuals never become a wall of sound. */
  private activeTrafficPasses = 0
  private trafficStops = new Set<() => void>()
  /** One-shot output nodes are disconnected after their longest possible tail. */
  private oneShotStops = new Set<() => void>()

  /** 0..1 — the transition scene pulls this down to strip the score back. */
  musicIntensity = 1

  get ready() {
    return this.started && this.ctx?.state === 'running'
  }

  private isRunning(): boolean {
    return Boolean(this.started && this.ctx && this.ctx.state === 'running')
  }

  private onContextRunning() {
    if (!this.isRunning()) return
    this.everRunning = true
    if (this.settings) this.applySettings(this.settings)
    if (this.currentAmbience !== 'none' && !this.ambienceLayer) {
      void this.startAmbienceLayer(this.currentAmbience, 1.6)
    }
    if (this.currentMusic !== 'none' && !this.musicLayer) {
      void this.startMusicLayer(this.currentMusic, 3.0)
    }
  }

  /** Must be called from a user gesture. Safe to call repeatedly. */
  async init(): Promise<void> {
    if (this.started) {
      if (this.ctx?.state === 'suspended') {
        await this.ctx.resume().catch(() => {})
      }
      if (this.ctx?.state === 'running') this.onContextRunning()
      return
    }
    try {
      const Ctor: typeof AudioContext =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      if (!Ctor) return
      const ctx = new Ctor()
      this.ctx = ctx

      this.master = ctx.createGain()
      this.master.gain.value = 0.85
      this.master.connect(ctx.destination)

      // A short synthetic hall. Cheap, and it is most of why this does not
      // sound like beeps in a vacuum.
      this.reverb = ctx.createConvolver()
      this.reverb.buffer = this.makeImpulse(2.6, 2.4)
      const wet = ctx.createGain()
      wet.gain.value = 0.55
      this.reverb.connect(wet)
      wet.connect(this.master)
      this.reverbSend = ctx.createGain()
      this.reverbSend.gain.value = 1
      this.reverbSend.connect(this.reverb)

      this.musicBus = ctx.createGain()
      this.scoreBus = ctx.createGain()
      this.ambienceBus = ctx.createGain()
      this.sfxBus = ctx.createGain()
      for (const bus of [this.musicBus, this.ambienceBus, this.sfxBus]) {
        bus.connect(this.master)
      }
      this.scoreBus.connect(this.musicBus)
      // Music and one-shots feed the hall; ambience stays dry so it sits behind.
      const musicSend = ctx.createGain()
      musicSend.gain.value = 0.35
      this.musicBus.connect(musicSend)
      musicSend.connect(this.reverbSend)
      const sfxSend = ctx.createGain()
      sfxSend.gain.value = 0.22
      this.sfxBus.connect(sfxSend)
      sfxSend.connect(this.reverbSend)

      this.noiseBuffer = this.makeNoise(4)
      this.crackleBuffer = this.makeCrackle(3)
      this.started = true
      ctx.addEventListener?.('statechange', () => {
        if (ctx.state === 'running') this.onContextRunning()
      })
      if (this.settings) this.applySettings(this.settings)
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {})
      }
      if (ctx.state === 'running') this.onContextRunning()
    } catch {
      // Audio is entirely optional. If the context cannot be created the game
      // runs silently rather than failing.
      this.started = false
    }
  }

  applySettings(s: Settings) {
    this.settings = s
    if (!this.ctx || !this.master) return
    const t = this.ctx.currentTime
    const m = this.muted ? 0 : s.masterVolume
    this.master.gain.setTargetAtTime(m, t, 0.05)
    this.musicBus?.gain.setTargetAtTime(s.musicVolume, t, 0.08)
    this.scoreBus?.gain.setTargetAtTime(this.musicIntensity, t, 0.08)
    this.ambienceBus?.gain.setTargetAtTime(s.ambienceVolume, t, 0.08)
    this.sfxBus?.gain.setTargetAtTime(s.sfxVolume, t, 0.05)
  }

  setMuted(v: boolean) {
    this.muted = v
    if (this.settings) this.applySettings(this.settings)
  }

  /** Strips the score back without changing the user's music volume setting. */
  setMusicIntensity(v: number) {
    this.musicIntensity = Math.max(0, Math.min(1, v))
    if (this.settings) this.applySettings(this.settings)
  }

  // ── buffers ─────────────────────────────────────────────────────────────

  private makeNoise(seconds: number): AudioBuffer {
    const ctx = this.ctx!
    const len = Math.floor(ctx.sampleRate * seconds)
    const buf = ctx.createBuffer(1, len, ctx.sampleRate)
    const d = buf.getChannelData(0)
    // Pink-ish noise (Voss). Warmer and far less fatiguing than white.
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1
      b0 = 0.99886 * b0 + w * 0.0555179
      b1 = 0.99332 * b1 + w * 0.0750759
      b2 = 0.969 * b2 + w * 0.153852
      b3 = 0.8665 * b3 + w * 0.3104856
      b4 = 0.55 * b4 + w * 0.5329522
      b5 = -0.7616 * b5 - w * 0.016898
      d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11
      b6 = w * 0.115926
    }
    return buf
  }

  private makeCrackle(seconds: number): AudioBuffer {
    const ctx = this.ctx!
    const len = Math.floor(ctx.sampleRate * seconds)
    const buf = ctx.createBuffer(1, len, ctx.sampleRate)
    const d = buf.getChannelData(0)
    // Sparse dust pops + tiny mechanical gear tooth ticks over faint surface hiss.
    let lp = 0
    for (let i = 0; i < len; i++) {
      const hiss = (Math.random() * 2 - 1) * 0.015
      lp = lp * 0.72 + hiss * 0.28
      let sample = lp
      if (Math.random() < 0.00055) {
        sample += (Math.random() * 2 - 1) * (0.28 + Math.random() * 0.35)
      }
      d[i] = sample
    }
    return buf
  }

  private getVocalFryMachineCurve(): Float32Array<ArrayBuffer> {
    if (this.vocalFryMachineCurve) return this.vocalFryMachineCurve
    const n = 4096
    const curve = new Float32Array(new ArrayBuffer(n * Float32Array.BYTES_PER_ELEMENT))
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / (n - 1) - 1
      const gated = Math.abs(x) < 0.028 ? x * 0.15 : x
      const q = Math.round(gated * 14) / 14
      const shaped = q >= 0 ? Math.tanh(q * 3.6) : -Math.tanh(-q * 2.2) * 0.68
      curve[i] = Math.max(-1, Math.min(1, shaped))
    }
    this.vocalFryMachineCurve = curve
    return curve
  }

  private makeImpulse(seconds: number, decay: number): AudioBuffer {
    const ctx = this.ctx!
    const len = Math.floor(ctx.sampleRate * seconds)
    const buf = ctx.createBuffer(2, len, ctx.sampleRate)
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c)
      for (let i = 0; i < len; i++) {
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay)
      }
    }
    return buf
  }

  private noiseSource(): AudioBufferSourceNode {
    const src = this.ctx!.createBufferSource()
    src.buffer = this.noiseBuffer
    src.loop = true
    return src
  }

  // ── optional file override ───────────────────────────────────────────────

  private async tryLoadFile(slot: string): Promise<AudioBuffer | null> {
    if (this.fileCache.has(slot)) return this.fileCache.get(slot) ?? null
    const url = FILE_SLOTS[slot]
    if (!url || !this.ctx) {
      this.fileCache.set(slot, null)
      return null
    }
    try {
      const res = await fetch(url, { cache: 'force-cache' })
      // A dev server happily returns index.html for a missing file; reject that.
      const type = res.headers.get('content-type') ?? ''
      if (!res.ok || type.includes('text/html')) {
        this.fileCache.set(slot, null)
        return null
      }
      const arr = await res.arrayBuffer()
      if (arr.byteLength < 512) {
        this.fileCache.set(slot, null)
        return null
      }
      const buf = await this.ctx.decodeAudioData(arr)
      this.fileCache.set(slot, buf)
      return buf
    } catch {
      this.fileCache.set(slot, null)
      return null
    }
  }

  private loadOptionalFile(url: string): Promise<AudioBuffer | null> {
    const cached = this.optionalFileCache.get(url)
    if (cached) return cached
    if (!this.ctx) return Promise.resolve(null)

    const ctx = this.ctx
    const pending = (async () => {
      try {
        const res = await fetch(url, { cache: 'force-cache' })
        const type = res.headers.get('content-type') ?? ''
        if (!res.ok || type.includes('text/html')) return null
        const arr = await res.arrayBuffer()
        if (arr.byteLength < 512) return null
        return await ctx.decodeAudioData(arr)
      } catch {
        return null
      }
    })()
    this.optionalFileCache.set(url, pending)
    void pending.then((buffer) => {
      // A transient preload failure must not poison parking-lot entry. Keep
      // successful decoded buffers, but allow the scene-entry request to retry.
      if (!buffer && this.optionalFileCache.get(url) === pending) {
        this.optionalFileCache.delete(url)
      }
    })
    return pending
  }

  private playBuffer(
    buf: AudioBuffer,
    bus: AudioNode,
    loop: boolean,
    onEnded?: () => void,
  ): Layer {
    const ctx = this.ctx!
    const src = ctx.createBufferSource()
    src.buffer = buf
    src.loop = loop
    const gain = ctx.createGain()
    gain.gain.value = 0
    src.connect(gain)
    gain.connect(bus)
    let released = false
    const release = () => {
      if (released) return
      released = true
      try { gain.disconnect() } catch { /* already disconnected */ }
      onEnded?.()
    }
    src.onended = release
    src.start()
    return {
      gain,
      source: src,
      stop: () => {
        try {
          src.stop(ctx.currentTime + 0.05)
        } catch {
          /* already stopped */
        }
        setTimeout(release, 120)
      },
    }
  }

  // ── ambience ─────────────────────────────────────────────────────────────

  async ambience(id: AmbienceId, fade = 1.6) {
    const changed = this.currentAmbience !== id
    this.currentAmbience = id
    if (!this.isRunning() || !this.ctx || !this.ambienceBus) {
      if ((changed || id === 'none') && this.ambienceLayer) {
        this.ambienceLayer.stop()
        this.ambienceLayer = null
      }
      return
    }
    if (!changed && this.ambienceLayer) return

    const old = this.ambienceLayer
    if (old) {
      const t = this.ctx.currentTime
      old.gain.gain.cancelScheduledValues(t)
      old.gain.gain.setValueAtTime(old.gain.gain.value, t)
      old.gain.gain.linearRampToValueAtTime(0, t + fade)
      setTimeout(() => old.stop(), fade * 1000 + 120)
    }
    this.ambienceLayer = null
    if (id === 'none') {
      this.ambienceToken += 1
      return
    }
    await this.startAmbienceLayer(id, fade)
  }

  private async startAmbienceLayer(id: AmbienceId, fade: number) {
    if (!this.isRunning() || !this.ctx || !this.ambienceBus || id === 'none') return
    const token = ++this.ambienceToken
    const file = await this.tryLoadFile(`ambience:${id}`)
    if (
      token !== this.ambienceToken ||
      !this.isRunning() ||
      !this.ctx ||
      !this.ambienceBus ||
      this.currentAmbience !== id
    ) {
      return
    }

    const layer = file
      ? this.playBuffer(file, this.ambienceBus, true)
      : this.buildAmbience(id)
    if (!layer) return
    // A newer request may have landed while the file was decoding.
    if (token !== this.ambienceToken || this.currentAmbience !== id) {
      layer.stop()
      return
    }
    this.ambienceLayer = layer
    const t = this.ctx.currentTime
    layer.gain.gain.setValueAtTime(0, t)
    layer.gain.gain.linearRampToValueAtTime(1, t + fade)
  }

  private buildAmbience(id: AmbienceId): Layer | null {
    const ctx = this.ctx!
    const out = ctx.createGain()
    out.gain.value = 0
    out.connect(this.ambienceBus!)
    const stops: (() => void)[] = []

    /** A filtered noise bed with a slow breathing LFO. */
    const bed = (
      type: BiquadFilterType,
      freq: number,
      q: number,
      level: number,
      lfoRate: number,
      lfoDepth: number,
    ) => {
      const src = this.noiseSource()
      const filt = ctx.createBiquadFilter()
      filt.type = type
      filt.frequency.value = freq
      filt.Q.value = q
      const g = ctx.createGain()
      g.gain.value = level
      src.connect(filt)
      filt.connect(g)
      g.connect(out)
      if (lfoDepth > 0) {
        const lfo = ctx.createOscillator()
        lfo.frequency.value = lfoRate
        const lg = ctx.createGain()
        lg.gain.value = lfoDepth
        lfo.connect(lg)
        lg.connect(g.gain)
        lfo.start()
        stops.push(() => {
          try { lfo.stop() } catch { /* noop */ }
        })
      }
      src.start()
      stops.push(() => {
        try { src.stop() } catch { /* noop */ }
      })
      return { filt, g }
    }

    /** Sparse scheduled one-shots: birds, chimes, gusts, water glints, passing cars. */
    const sparse = (minGap: number, maxGap: number, fire: () => void) => {
      let timer: ReturnType<typeof setTimeout>
      const loop = () => {
        if (ctx.state === 'running') fire()
        timer = setTimeout(loop, (minGap + Math.random() * (maxGap - minGap)) * 1000)
      }
      timer = setTimeout(loop, (minGap + Math.random() * (maxGap - minGap)) * 1000)
      stops.push(() => clearTimeout(timer))
    }

    const bird = (baseHz: number, level = 0.06) => {
      const t = ctx.currentTime
      const o = ctx.createOscillator()
      o.type = 'sine'
      const overtone = ctx.createOscillator()
      overtone.type = 'sine'
      const g = ctx.createGain()
      const og = ctx.createGain()
      const pan = ctx.createStereoPanner()
      pan.pan.value = (Math.random() - 0.5) * 1.45
      const warbler = Math.random() > 0.45
      const notes = warbler ? 2 + Math.floor(Math.random() * 2) : 2 + Math.floor(Math.random() * 3)
      const step = warbler ? 0.145 : 0.105
      const pitch0 = baseHz * (0.9 + Math.random() * 0.26)
      o.frequency.setValueAtTime(pitch0, t)
      overtone.frequency.setValueAtTime(pitch0 * 2, t)
      g.gain.setValueAtTime(0.0001, t)
      og.gain.value = 0.18
      for (let i = 0; i < notes; i++) {
        const nt = t + i * step
        const ratio = warbler
          ? (i % 2 === 0 ? 1.18 : 0.92) + Math.random() * 0.14
          : 0.86 + Math.random() * 0.52
        const nextHz = baseHz * ratio
        o.frequency.exponentialRampToValueAtTime(nextHz, nt + step * 0.48)
        overtone.frequency.exponentialRampToValueAtTime(nextHz * 2, nt + step * 0.48)
        g.gain.linearRampToValueAtTime(level * (1 - i * 0.12), nt + 0.015)
        g.gain.exponentialRampToValueAtTime(0.0001, nt + step * 0.88)
      }
      o.connect(g)
      overtone.connect(og)
      og.connect(g)
      g.connect(pan)
      pan.connect(out)
      const send = ctx.createGain()
      send.gain.value = 0.56
      g.connect(send)
      send.connect(this.reverbSend!)
      const end = t + notes * step + 0.22
      o.start(t)
      overtone.start(t)
      o.stop(end)
      overtone.stop(end)
    }

    /** A brisk stereo-sweeping wind gust with optional foliage brush. */
    const windGust = (
      minHz: number,
      maxHz: number,
      level: number,
      duration: number,
      withFoliage = true,
    ) => {
      const t = ctx.currentTime
      const dir = Math.random() > 0.5 ? 1 : -1
      const src = this.noiseSource()
      const filt = ctx.createBiquadFilter()
      filt.type = 'bandpass'
      filt.Q.value = 1.05
      const peakHz = maxHz * (0.85 + Math.random() * 0.3)
      filt.frequency.setValueAtTime(minHz, t)
      filt.frequency.exponentialRampToValueAtTime(peakHz, t + duration * 0.38)
      filt.frequency.exponentialRampToValueAtTime(minHz * 0.85, t + duration)
      const g = ctx.createGain()
      g.gain.setValueAtTime(0.0001, t)
      g.gain.linearRampToValueAtTime(level, t + duration * 0.34)
      g.gain.exponentialRampToValueAtTime(0.0001, t + duration)
      const pan = ctx.createStereoPanner()
      pan.pan.setValueAtTime(-0.68 * dir, t)
      pan.pan.linearRampToValueAtTime(0.68 * dir, t + duration)
      src.connect(filt)
      filt.connect(g)
      g.connect(pan)
      pan.connect(out)
      src.start(t)
      src.stop(t + duration + 0.05)

      if (withFoliage) {
        const leafSrc = this.noiseSource()
        const leafFilt = ctx.createBiquadFilter()
        leafFilt.type = 'bandpass'
        leafFilt.frequency.value = 620 + Math.random() * 330
        leafFilt.Q.value = 0.8
        const leafRolloff = ctx.createBiquadFilter()
        leafRolloff.type = 'lowpass'
        leafRolloff.frequency.value = 1600
        leafRolloff.Q.value = 0.6
        const foliagePeak = Math.min(0.025, level * 0.28)
        const lg = ctx.createGain()
        lg.gain.setValueAtTime(0.0001, t + duration * 0.14)
        lg.gain.linearRampToValueAtTime(foliagePeak, t + duration * 0.42)
        lg.gain.exponentialRampToValueAtTime(0.0001, t + duration * 0.96)
        leafSrc.connect(leafFilt)
        leafFilt.connect(leafRolloff)
        leafRolloff.connect(lg)
        lg.connect(pan)
        leafSrc.start(t + duration * 0.12)
        leafSrc.stop(t + duration + 0.04)
      }
    }

    /** Delicate shimmering creek/pond water glints — soft liquid droplets in stereo. */
    const waterShimmer = (baseHz: number, level = 0.018) => {
      const now = ctx.currentTime
      const drops = 2 + Math.floor(Math.random() * 3)
      const basePan = (Math.random() - 0.5) * 1.3
      for (let i = 0; i < drops; i++) {
        const t = now + i * (0.075 + Math.random() * 0.09)
        const hz = baseHz * (0.76 + Math.random() * 0.65)
        const dur = 0.055 + Math.random() * 0.05
        const o = ctx.createOscillator()
        o.type = 'sine'
        o.frequency.setValueAtTime(hz, t)
        o.frequency.exponentialRampToValueAtTime(hz * (1.14 + Math.random() * 0.12), t + dur)
        const g = ctx.createGain()
        g.gain.setValueAtTime(0.0001, t)
        g.gain.linearRampToValueAtTime(level * (0.65 + Math.random() * 0.5), t + 0.009)
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
        const pan = ctx.createStereoPanner()
        pan.pan.value = Math.max(-0.85, Math.min(0.85, basePan + (Math.random() - 0.5) * 0.35))
        o.connect(g)
        g.connect(pan)
        pan.connect(out)
        const send = ctx.createGain()
        send.gain.value = 0.42
        g.connect(send)
        send.connect(this.reverbSend!)
        o.start(t)
        o.stop(t + dur + 0.03)
      }
    }

    const chime = (hz: number, level = 0.05) => {
      const t = ctx.currentTime
      const o = ctx.createOscillator()
      o.type = 'sine'
      o.frequency.value = hz
      const g = ctx.createGain()
      const pan = ctx.createStereoPanner()
      pan.pan.value = (Math.random() - 0.5) * 1.15
      g.gain.setValueAtTime(0, t)
      g.gain.linearRampToValueAtTime(level, t + 0.01)
      g.gain.exponentialRampToValueAtTime(0.0001, t + 2.6)
      o.connect(g)
      g.connect(pan)
      pan.connect(out)
      const send = ctx.createGain()
      send.gain.value = 0.8
      g.connect(send)
      send.connect(this.reverbSend!)
      o.start(t)
      o.stop(t + 2.8)
    }

    /** A small dry leaf or paper movement, placed somewhere off the path. */
    const rustle = (freq: number, level: number, duration: number) => {
      const t = ctx.currentTime
      const src = this.noiseSource()
      const filt = ctx.createBiquadFilter()
      filt.type = 'bandpass'
      filt.frequency.value = freq * (0.82 + Math.random() * 0.36)
      filt.Q.value = 0.72
      const g = ctx.createGain()
      g.gain.setValueAtTime(0.0001, t)
      g.gain.linearRampToValueAtTime(level, t + duration * 0.18)
      g.gain.exponentialRampToValueAtTime(0.0001, t + duration)
      const pan = ctx.createStereoPanner()
      pan.pan.value = (Math.random() - 0.5) * 1.7
      src.connect(filt)
      filt.connect(g)
      g.connect(pan)
      pan.connect(out)
      src.start(t)
      src.stop(t + duration + 0.04)
    }

    /** A car passing on a road somewhere out of sight. */
    const passingCar = (peak = 0.12) => {
      const t = ctx.currentTime
      const src = this.noiseSource()
      const filt = ctx.createBiquadFilter()
      filt.type = 'bandpass'
      filt.Q.value = 1.1
      filt.frequency.setValueAtTime(220, t)
      filt.frequency.linearRampToValueAtTime(620, t + 1.5)
      filt.frequency.linearRampToValueAtTime(180, t + 3.4)
      const g = ctx.createGain()
      const pan = ctx.createStereoPanner()
      const direction = Math.random() > 0.5 ? 1 : -1
      g.gain.setValueAtTime(0, t)
      g.gain.linearRampToValueAtTime(peak, t + 1.4)
      g.gain.linearRampToValueAtTime(0, t + 3.4)
      pan.pan.setValueAtTime(-0.72 * direction, t)
      pan.pan.linearRampToValueAtTime(0.72 * direction, t + 3.4)
      src.connect(filt)
      filt.connect(g)
      g.connect(pan)
      pan.connect(out)
      src.start(t)
      src.stop(t + 3.6)
    }

    /** Wood snapping and embers settling in the grate, once or in a run. */
    const crackle = (times = 1, scale = 1) => {
      const now = ctx.currentTime
      for (let i = 0; i < times; i++) {
        const t = now + i * (0.035 + Math.random() * 0.075)
        const src = this.noiseSource()
        const filt = ctx.createBiquadFilter()
        filt.type = 'bandpass'
        filt.Q.value = 1.5
        filt.frequency.value = 820 + Math.random() * 1350
        const g = ctx.createGain()
        const peak = (0.014 + Math.random() * 0.042) * scale
        g.gain.setValueAtTime(0.0001, t)
        g.gain.linearRampToValueAtTime(Math.max(0.0002, peak), t + 0.003)
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.018 + Math.random() * 0.032)
        const pan = ctx.createStereoPanner()
        pan.pan.value = (Math.random() - 0.5) * 0.4
        src.connect(filt)
        filt.connect(g)
        g.connect(pan)
        pan.connect(out)
        src.start(t)
        src.stop(t + 0.075)
      }
      if (times >= 3 || Math.random() > 0.65) {
        const pop = this.noiseSource()
        const low = ctx.createBiquadFilter()
        low.type = 'bandpass'
        low.frequency.value = 180 + Math.random() * 120
        low.Q.value = 1.3
        const pg = ctx.createGain()
        pg.gain.setValueAtTime(0.0001, now)
        pg.gain.linearRampToValueAtTime(Math.max(0.0002, 0.032 * scale), now + 0.004)
        pg.gain.exponentialRampToValueAtTime(0.0001, now + 0.085)
        pop.connect(low)
        low.connect(pg)
        pg.connect(out)
        pop.start(now)
        pop.stop(now + 0.1)
      }
    }

    switch (id) {
      case 'cabin':
        bed('lowpass', 240, 0.7, 0.048, 0.3, 0.022) // the fire drawing
        bed('bandpass', 360, 1.3, 0.012, 0.08, 0.006) // muffled blizzard breath at the glass
        sparse(0.28, 1.15, () => crackle())
        sparse(4.8, 11.0, () => crackle(4, 0.85))
        break
      case 'bedroom':
        bed('lowpass', 310, 0.7, 0.044, 0.07, 0.012) // warm cabin room tone
        bed('bandpass', 560, 1.1, 0.01, 0.13, 0.006) // gentle autumn draft at the curtain
        sparse(9, 19, () => bird(2450, 0.026)) // distant autumn birds outside the window
        break
      case 'cottage':
        bed('lowpass', 480, 0.6, 0.052, 0.09, 0.018) // autumn valley air
        bed('bandpass', 520, 0.75, 0.016, 0.14, 0.007) // gentle low-mid autumn breeze
        bed('bandpass', 920, 0.85, 0.02, 0.34, 0.007) // distant woodland creek
        sparse(5.5, 12.5, () => windGust(340, 1020, 0.048, 3.6, true)) // brisk autumn gusts
        sparse(2.6, 6.2, () => waterShimmer(2050, 0.017)) // creek surface shimmer
        sparse(4.8, 11.5, () => bird(2550, 0.042)) // distant autumn birdsong
        sparse(6.5, 14, () => rustle(1150, 0.018, 0.82)) // falling autumn leaves
        break
      case 'town':
        bed('lowpass', 420, 0.6, 0.044, 0.1, 0.018) // open park breeze
        bed('bandpass', 720, 0.9, 0.03, 0.06, 0.012) // distant park life
        sparse(6, 13.5, () => windGust(300, 960, 0.05, 4.0, true)) // brisk gusts over Big Hill & maples
        sparse(3.8, 8.8, () => waterShimmer(1850, 0.015)) // park pond shimmer
        sparse(6.5, 13.5, () => bird(2320, 0.036)) // park canopy birdsong
        sparse(7.5, 15.5, () => rustle(1720, 0.018, 0.78)) // leaf drift along loop trail
        sparse(18, 34, () => chime(392, 0.072)) // distant town bell
        break
      case 'stormRoad': {
        const thunderSwell = () => {
          const t = ctx.currentTime
          const noise = this.noiseSource()
          const low = ctx.createBiquadFilter()
          low.type = 'lowpass'
          low.frequency.setValueAtTime(165, t)
          low.frequency.exponentialRampToValueAtTime(54, t + 4.4)
          low.Q.value = 0.62
          const env = ctx.createGain()
          const peak = 0.052 + Math.random() * 0.028
          env.gain.setValueAtTime(0.0001, t)
          env.gain.linearRampToValueAtTime(peak * 0.36, t + 0.25)
          env.gain.linearRampToValueAtTime(peak, t + 0.85)
          env.gain.exponentialRampToValueAtTime(0.0001, t + 4.9)

          const sub = ctx.createOscillator()
          sub.type = 'sine'
          sub.frequency.setValueAtTime(42, t)
          sub.frequency.exponentialRampToValueAtTime(28, t + 4.2)
          const subGain = ctx.createGain()
          subGain.gain.setValueAtTime(0.0001, t)
          subGain.gain.linearRampToValueAtTime(peak * 0.22, t + 0.6)
          subGain.gain.exponentialRampToValueAtTime(0.0001, t + 4.4)

          const pan = ctx.createStereoPanner()
          pan.pan.value = (Math.random() - 0.5) * 0.55

          noise.connect(low)
          low.connect(env)
          env.connect(pan)
          sub.connect(subGain)
          subGain.connect(pan)
          pan.connect(out)

          noise.start(t)
          sub.start(t)
          noise.stop(t + 5.0)
          sub.stop(t + 4.6)
        }
        bed('lowpass', 210, 0.72, 0.056, 0.07, 0.016) // hollow wet road tone
        bed('bandpass', 1380, 0.65, 0.068, 0.16, 0.022) // steady rain patter on wet asphalt
        bed('highpass', 3600, 0.55, 0.024, 0.24, 0.01) // fine rain mist hiss
        sparse(5.2, 11.5, () => windGust(240, 860, 0.056, 4.4, true)) // rain-laden headwind gusts
        sparse(1.5, 3.8, () => waterShimmer(1520, 0.013)) // puddle splash & dripping eaves
        sparse(13.5, 25.0, thunderSwell) // low distant thunder swells
        break
      }
      case 'afterRain':
        bed('lowpass', 260, 0.65, 0.03, 0.05, 0.01) // very quiet cool pre-dawn air
        bed('bandpass', 700, 0.8, 0.007, 0.09, 0.004) // a thin breath along the water
        sparse(1.8, 4.6, () => waterShimmer(1480, 0.011)) // dripping eaves & puddle shimmer
        sparse(14, 26, () => bird(2650, 0.02)) // one far-off bird before dawn
        sparse(26, 48, () => passingCar(0.03)) // a distant car, faint, somewhere else
        break
      case 'signalDecay': {
        // Low server-room hum: two slightly detuned mains-hum oscillators.
        for (const [hz, level] of [[55, 0.018], [110.4, 0.007]] as const) {
          const o = ctx.createOscillator()
          o.type = 'sine'
          o.frequency.value = hz
          const hg = ctx.createGain()
          hg.gain.value = level
          o.connect(hg)
          hg.connect(out)
          o.start()
          stops.push(() => {
            try { o.stop() } catch { /* noop */ }
          })
        }
        bed('lowpass', 240, 0.6, 0.026, 0.05, 0.008) // fan-cooled air
        bed('highpass', 5200, 0.5, 0.005, 0.2, 0.002) // faint data-stream hiss
        // A slow filtered sweep, like a distant scanner passing.
        const sweep = bed('bandpass', 900, 2.4, 0.007, 0.07, 0.003)
        const sweepLfo = ctx.createOscillator()
        sweepLfo.frequency.value = 0.045
        const sweepDepth = ctx.createGain()
        sweepDepth.gain.value = 620
        sweepLfo.connect(sweepDepth)
        sweepDepth.connect(sweep.filt.frequency)
        sweepLfo.start()
        stops.push(() => {
          try { sweepLfo.stop() } catch { /* noop */ }
        })
        // Sparse digital ticks: tiny quantized squares, quiet and placed off-centre.
        sparse(1.4, 4.2, () => {
          const t = ctx.currentTime
          const n = 1 + Math.floor(Math.random() * 3)
          const pan = ctx.createStereoPanner()
          pan.pan.value = (Math.random() - 0.5) * 1.4
          pan.connect(out)
          for (let i = 0; i < n; i++) {
            const s = t + i * 0.055
            const o = ctx.createOscillator()
            o.type = 'square'
            o.frequency.value = [1760, 2093, 2637, 3136][Math.floor(Math.random() * 4)]
            const tg = ctx.createGain()
            tg.gain.setValueAtTime(0.0001, s)
            tg.gain.linearRampToValueAtTime(0.0045, s + 0.002)
            tg.gain.exponentialRampToValueAtTime(0.0001, s + 0.03)
            o.connect(tg)
            tg.connect(pan)
            o.start(s)
            o.stop(s + 0.04)
          }
        })
        sparse(8, 17, () => chime([523.25, 622.25, 783.99, 932.33][Math.floor(Math.random() * 4)], 0.034)) // distant glassy chimes
        break
      }
      case 'forest':
        bed('lowpass', 620, 0.7, 0.058, 0.11, 0.02) // leaves
        bed('highpass', 2600, 0.6, 0.028, 0.35, 0.012) // insects
        bed('bandpass', 1480, 0.8, 0.052, 0.5, 0.014) // stream
        sparse(7, 15, () => windGust(280, 840, 0.044, 4.2, true)) // canopy wind
        sparse(2.4, 5.8, () => waterShimmer(1950, 0.019)) // stream glints
        sparse(5, 12, () => bird(2800, 0.042))
        sparse(7.5, 15, () => rustle(1650, 0.024, 0.9))
        break
      case 'water':
        bed('bandpass', 900, 0.7, 0.078, 0.28, 0.02) // ripples
        bed('lowpass', 380, 0.6, 0.04, 0.14, 0.014)
        bed('highpass', 3200, 0.5, 0.016, 0.4, 0.008) // reeds
        sparse(1.9, 4.6, () => waterShimmer(1680, 0.023)) // lake shimmer
        sparse(8, 17, () => windGust(260, 720, 0.036, 4.4, false)) // open water breeze
        sparse(6, 16, () => bird(1700, 0.038))
        break
      case 'mountain':
        bed('bandpass', 480, 0.55, 0.095, 0.06, 0.032) // ridge wind
        bed('highpass', 1800, 0.4, 0.026, 0.09, 0.014)
        sparse(6, 13.5, () => windGust(260, 900, 0.064, 5.1, false)) // sweeping alpine gusts
        sparse(9, 22, () => chime(523.25 * (Math.random() > 0.5 ? 1 : 1.5), 0.05))
        break
      case 'transition':
        bed('lowpass', 340, 0.6, 0.05, 0.08, 0.02) // distant traffic
        bed('bandpass', 760, 0.8, 0.026, 0.2, 0.014) // leaves, thinning
        sparse(9, 22, () => rustle(1250, 0.016, 0.75))
        sparse(11, 26, () => passingCar())
        break
      case 'parkingLot':
        bed('lowpass', 300, 0.6, 0.068, 0.05, 0.018) // road hum
        bed('bandpass', 1420, 0.65, 0.062, 0.16, 0.02) // midnight thunderstorm rain on wet asphalt
        bed('highpass', 3400, 0.55, 0.02, 0.22, 0.01) // fine storm mist hiss
        bed('bandpass', 92, 1.8, 0.022, 0.035, 0.006) // rooftop HVAC drone
        bed('bandpass', 2400, 3.2, 0.009, 0.02, 0.004) // streetlight hum
        // Visible traffic owns every pass sound in this scene. Only wind gusts
        // and wet debris live in the ambience, so sound and headlights agree.
        sparse(5.8, 12.8, () => windGust(260, 840, 0.044, 3.9, true))
        sparse(1.8, 4.4, () => waterShimmer(1620, 0.012))
        break
      case 'car':
        bed('lowpass', 190, 0.72, 0.052, 0.04, 0.012) // muffled outside storm
        bed('bandpass', 520, 0.9, 0.028, 0.14, 0.008) // soft warm rain drumming on windshield & roof
        bed('bandpass', 2400, 3.2, 0.003, 0.02, 0.002)
        break
      default:
        break
    }

    return {
      gain: out,
      stop: () => {
        stops.forEach((s) => s())
        try {
          out.disconnect()
        } catch {
          /* noop */
        }
      },
    }
  }

  // ── music ────────────────────────────────────────────────────────────────

  async music(id: MusicId, fade = 3.5, intensity = 1) {
    const changed = this.currentMusic !== id
    if (changed) this.currentMusic = id
    // Intensity and cue ownership change atomically. A new cue defaults to a
    // full mix, while authored moments can request a restrained score without
    // also turning down personal media on the parent music bus.
    this.setMusicIntensity(intensity)
    if (!this.isRunning() || !this.ctx || !this.scoreBus) {
      if ((changed || id === 'none') && this.musicLayer) {
        this.musicLayer.stop()
        this.musicLayer = null
      }
      return
    }
    if (!changed && this.musicLayer) return

    const old = this.musicLayer
    if (old) {
      const t = this.ctx.currentTime
      old.gain.gain.cancelScheduledValues(t)
      old.gain.gain.setValueAtTime(old.gain.gain.value, t)
      old.gain.gain.linearRampToValueAtTime(0, t + fade)
      setTimeout(() => old.stop(), fade * 1000 + 150)
    }
    this.musicLayer = null
    if (id === 'none') {
      this.musicToken += 1
      return
    }
    await this.startMusicLayer(id, fade)
  }

  private async startMusicLayer(id: MusicId, fade: number) {
    if (!this.isRunning() || !this.ctx || !this.scoreBus || id === 'none') return
    const token = ++this.musicToken
    const file = await this.tryLoadFile(`music:${id}`)
    if (
      token !== this.musicToken ||
      !this.isRunning() ||
      !this.ctx ||
      !this.scoreBus ||
      this.currentMusic !== id
    ) {
      return
    }

    const layer = file ? this.playBuffer(file, this.scoreBus, true) : this.buildMusic(id)
    if (!layer) return
    if (token !== this.musicToken || this.currentMusic !== id) {
      layer.stop()
      return
    }
    this.musicLayer = layer
    const t = this.ctx.currentTime
    layer.gain.gain.setValueAtTime(0, t)
    layer.gain.gain.linearRampToValueAtTime(1, t + fade)
  }

  private buildMusic(id: MusicId): Layer | null {
    if (id === 'none') return null
    const theme = THEMES[id]
    const ctx = this.ctx!
    const noiseBuffer = this.noiseBuffer
    const out = ctx.createGain()
    out.gain.value = 0
    out.connect(this.scoreBus!)

    let chordIndex = 0
    let motifCounter = 0
    let stopped = false
    const timers: ReturnType<typeof setTimeout>[] = []

    const voice = (
      freq: number,
      start: number,
      dur: number,
      level: number,
      type: OscillatorType,
      detuneCents: number,
      cutoff = theme.cutoff,
    ) => {
      const o = ctx.createOscillator()
      o.type = type
      o.frequency.value = freq
      o.detune.value = detuneCents
      const g = ctx.createGain()
      const attack = Math.min(dur * 0.35, 1.6)
      const release = Math.min(dur * 0.5, 3.2)
      g.gain.setValueAtTime(0.0001, start)
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, level), start + attack)
      g.gain.setValueAtTime(Math.max(0.0002, level), start + Math.max(attack, dur - release))
      g.gain.exponentialRampToValueAtTime(0.0001, start + dur)
      // Gentle low-pass so pads stay soft rather than buzzy. Per-theme, because
      // how much top survives is most of what separates one biome from another.
      const filt = ctx.createBiquadFilter()
      filt.type = 'lowpass'
      filt.frequency.value = cutoff
      filt.Q.value = 0.4
      o.connect(filt)
      filt.connect(g)
      g.connect(out)
      o.start(start)
      o.stop(start + dur + 0.1)
    }

    /** Struck rather than bowed: instant attack, long tail. Bells and plucks. */
    const struck = (
      freq: number,
      start: number,
      dur: number,
      level: number,
      type: OscillatorType = 'sine',
      detuneCents = 0,
    ) => {
      const o = ctx.createOscillator()
      o.type = type
      o.frequency.value = freq
      if (detuneCents) o.detune.value = detuneCents
      const g = ctx.createGain()
      g.gain.setValueAtTime(0.0001, start)
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, level), start + 0.014)
      g.gain.exponentialRampToValueAtTime(0.0001, start + dur)
      o.connect(g)
      g.connect(out)
      o.start(start)
      o.stop(start + dur + 0.05)
    }

    /** A filtered swell of the shared pink noise — wind, water, room tone. */
    const breath = (
      start: number,
      dur: number,
      level: number,
      from: number,
      to: number,
      q: number,
    ) => {
      if (!noiseBuffer) return
      const src = ctx.createBufferSource()
      src.buffer = noiseBuffer
      src.loop = true
      const filt = ctx.createBiquadFilter()
      filt.type = 'bandpass'
      filt.frequency.setValueAtTime(from, start)
      filt.frequency.linearRampToValueAtTime(to, start + dur)
      filt.Q.value = q
      const g = ctx.createGain()
      g.gain.setValueAtTime(0.0001, start)
      g.gain.linearRampToValueAtTime(level, start + dur * 0.45)
      g.gain.linearRampToValueAtTime(0.0001, start + dur)
      src.connect(filt)
      filt.connect(g)
      g.connect(out)
      src.start(start)
      src.stop(start + dur + 0.05)
    }

    /**
     * The biome's own air, laid over the same pad-and-motif skeleton every
     * chapter shares. This is what stops the score reading as one long track
     * with the key changed.
     */
    const playTexture = (now: number, chord: number[]) => {
      const level = theme.textureGain
      if (level <= 0) return
      const span = theme.chordTime
      const root = theme.root + chord[0]
      switch (theme.texture) {
        case 'hearth':
          // Two soft low pulses per chord — a warm room breathing in the dark.
          for (let i = 0; i < 2; i++) {
            voice(note(root - 24), now + span * (0.05 + i * 0.5), 2.1, level, 'sine', 0, 300)
          }
          break
        case 'pluck':
          // A light arpeggio strolling up the chord: the town's small errands.
          for (let i = 0; i <= chord.length; i++) {
            const semis = chord[i % chord.length] + (i >= chord.length ? 12 : 0)
            struck(
              note(theme.root + semis + 12),
              now + span * 0.08 + i * theme.beat * 0.8,
              1.6,
              level,
              'triangle',
            )
          }
          break
        case 'rain':
          // Wet raindrop ticks and a narrow misty wash hanging over the minor pad.
          breath(now, span * 0.85, level * 0.65, 1650, 2200, 1.3)
          struck(note(root + 24), now + span * 0.18, 2.2, level * 0.62)
          struck(note(theme.root + chord[1] + 24), now + span * 0.54, 2.4, level * 0.48)
          struck(note(root + 19), now + span * 0.78, 2.6, level * 0.42)
          break
        case 'breath':
          // Wind through a canopy, tuned just enough to belong to the chord without ringing.
          breath(now, span * 0.92, level, note(root + 12), note(root + 19), 1.6)
          break
        case 'drip':
          // Two high drops per chord, far apart — water off a lifted paddle.
          struck(note(root + 24), now + span * 0.22, 3.4, level)
          struck(note(theme.root + chord[chord.length - 1] + 24), now + span * 0.61, 3.8, level * 0.8)
          break
        case 'wind':
          // One long gust rising and falling across the whole chord.
          breath(now, span, level, 190, 660, 1.4)
          break
        case 'bell':
          // Chord tones struck one at a time, high and slow, left to ring out.
          for (let i = 0; i < 3; i++) {
            const semis = chord[(chordIndex + i) % chord.length]
            struck(note(theme.root + semis + 24), now + span * (0.1 + i * 0.27), 6, level * (1 - i * 0.18))
          }
          break
        case 'nocturne':
          // Sparse, soft, high struck notes and a faint breath of cool air.
          breath(now + span * 0.05, span * 0.9, level * 0.4, 900, 1500, 1.1)
          struck(note(root + 24), now + span * 0.14, 6.5, level * 0.8, 'sine', -theme.detune * 0.5)
          struck(note(theme.root + chord[Math.min(2, chord.length - 1)] + 24), now + span * 0.5, 7, level * 0.6)
          struck(note(theme.root + chord[chord.length - 1] + 31), now + span * 0.82, 7, level * 0.4)
          break
        case 'bitcrush': {
          // Sparse quantized blips snapped to a half-beat grid, chord tones only,
          // plus a soft filtered noise stutter that gates on and off like a dropped stream.
          const grid = theme.beat * 0.5
          const slots = Math.floor((span * 0.9) / grid)
          const picks = [2, 5, 9, 12, 17].filter((s) => s < slots)
          picks.forEach((slot, i) => {
            const semis = chord[(i + chordIndex) % chord.length] + (i % 2 === 0 ? 24 : 31)
            struck(note(theme.root + semis), now + slot * grid, 0.09, level * 0.8, 'square', 0)
          })
          for (let i = 0; i < 3; i++) {
            breath(now + span * (0.2 + i * 0.07), 0.05, level * 0.7, 2400 + i * 700, 3600, 2.2)
          }
          struck(note(root + 36), now + span * 0.64, 0.05, level * 0.5, 'square', 0)
          struck(note(root + 36), now + span * 0.64 + grid * 0.75, 0.05, level * 0.35, 'square', 0)
          break
        }
        case 'seam':
          // Expansion joints under the tyres: a dull knock every few seconds.
          for (let t = 0; t < span; t += 2.6) breath(now + t, 0.17, level, 150, 95, 1)
          break
        case 'hum':
          // The lot's own note: a sodium lamp, barely moving all night.
          voice(note(root - 12), now, span * 1.3, level, 'sawtooth', 5, 170)
          voice(note(root - 12), now, span * 1.3, level * 0.9, 'sawtooth', -8, 170)
          break
        case 'chime':
          // Fragile detuned music-box chime for the overgrown dusk lot.
          struck(note(root + 12), now + span * 0.08, 4.5, level, 'sine', -theme.detune * 0.65)
          struck(
            note(theme.root + chord[Math.min(2, chord.length - 1)] + 12),
            now + span * 0.52,
            4.5,
            level * 0.8,
            'sine',
            theme.detune * 0.85,
          )
          break
        case 'returnChime':
          // The stars' bells brought back down to where she can reach them.
          struck(note(root + 12), now + span * 0.08, 4.5, level)
          struck(note(theme.root + chord[Math.min(2, chord.length - 1)] + 12), now + span * 0.52, 4.5, level * 0.8)
          break
        case 'none':
          break
      }
    }

    /**
     * The previous chapter's tune, thinned to a handful of notes and set an
     * octave down under this one. It is what makes a chapter a remix rather
     * than a new piece: you keep half-hearing where you have just been.
     */
    const carried = theme.carry ? octave(thin(THEMES[theme.carry].motif), -1) : null

    const playCarry = (now: number, chord: number[]) => {
      if (!carried || theme.carryGain <= 0) return
      // Enters late in the chord, where the chapter's own motif has finished.
      let t = now + theme.chordTime * 0.55
      for (const [semi, beats] of carried) {
        const d = beats * theme.beat * 1.5
        if (semi != null) {
          const f = note(theme.root + chord[0] + semi)
          voice(f, t, d * 0.9, theme.carryGain, 'sine', 3, Math.min(theme.cutoff, 850))
        }
        t += d
      }
    }

    const playChord = () => {
      if (stopped) return
      if (ctx.state !== 'running') {
        timers.push(setTimeout(playChord, 1200))
        return
      }
      const now = ctx.currentTime
      const chord = theme.chords[chordIndex % theme.chords.length]
      const dur = theme.chordTime * 1.25

      // Pad
      for (const semis of chord) {
        const f = note(theme.root + semis)
        voice(f, now, dur, theme.padGain, theme.padType, -theme.detune)
        voice(f, now, dur, theme.padGain * 0.8, theme.padType, theme.detune)
      }
      // Bass, an octave under the root of the voicing
      voice(note(theme.root + chord[0] - 12), now, dur, theme.bassGain, 'sine', 0)

      // Motif
      if (theme.motifEvery > 0 && motifCounter % theme.motifEvery === 0) {
        let t = now + theme.chordTime * 0.18
        for (const [semi, beats] of theme.motif) {
          const d = beats * theme.beat
          if (semi != null) {
            voice(note(theme.root + chord[0] + semi), t, d * 0.92, theme.motifGain, theme.motifType, 0)
          }
          t += d
        }
      }

      // The chapter before this one, every other chord, offset from the motif
      // above so the two lines take turns rather than talk over each other.
      if (motifCounter % 2 === 1) playCarry(now, chord)

      playTexture(now, chord)

      chordIndex++
      motifCounter++
      timers.push(setTimeout(playChord, theme.chordTime * 1000))
    }

    playChord()

    return {
      gain: out,
      stop: () => {
        stopped = true
        timers.forEach(clearTimeout)
        setTimeout(() => {
          try {
            out.disconnect()
          } catch {
            /* noop */
          }
        }, 4000)
      },
    }
  }

  // ── one-shots ────────────────────────────────────────────────────────────

  private oneShot(
    build: (t: number, dest: GainNode) => void,
    gain = 1,
    lifetimeMs = 8000,
  ) {
    if (!this.isRunning() || !this.ctx || !this.sfxBus) return
    const g = this.ctx.createGain()
    g.gain.value = gain
    g.connect(this.sfxBus)
    let cleaned = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const cleanup = () => {
      if (cleaned) return
      cleaned = true
      if (timer) clearTimeout(timer)
      this.oneShotStops.delete(cleanup)
      try { g.disconnect() } catch { /* already disconnected */ }
    }
    this.oneShotStops.add(cleanup)
    try {
      build(this.ctx.currentTime, g)
      timer = setTimeout(cleanup, Math.max(250, lifetimeMs))
    } catch (error) {
      cleanup()
      throw error
    }
  }

  footstep(
    surface: 'grass' | 'wood' | 'stone' | 'gravel' | 'asphalt' | 'water' | 'snow',
    intensity = 0.5,
  ) {
    if (!this.isRunning() || !this.ctx || !this.noiseBuffer) return
    const strength = Math.max(0.1, Math.min(1, intensity))
    this.stepParity = (this.stepParity + 1) & 1
    const footPan = this.stepParity === 0 ? -0.075 : 0.075

    if (surface === 'snow') {
      this.crunch(strength, footPan)
      return
    }

    const profile = {
      grass: { hz: 740, q: 0.85, dur: 0.11, level: 0.044, type: 'bandpass' as BiquadFilterType },
      wood: { hz: 420, q: 2.3, dur: 0.095, level: 0.062, type: 'bandpass' as BiquadFilterType },
      stone: { hz: 1680, q: 1.7, dur: 0.065, level: 0.05, type: 'bandpass' as BiquadFilterType },
      gravel: { hz: 1550, q: 0.9, dur: 0.1, level: 0.046, type: 'bandpass' as BiquadFilterType },
      asphalt: { hz: 1120, q: 1.2, dur: 0.075, level: 0.042, type: 'bandpass' as BiquadFilterType },
      water: { hz: 720, q: 0.8, dur: 0.21, level: 0.056, type: 'bandpass' as BiquadFilterType },
    }[surface]

    this.oneShot((t, dest) => {
      const ctx = this.ctx!
      const pan = ctx.createStereoPanner()
      pan.pan.value = footPan
      pan.connect(dest)

      const src = this.noiseSource()
      const filt = ctx.createBiquadFilter()
      filt.type = profile.type
      const baseHz = profile.hz * (0.88 + Math.random() * 0.24)
      filt.frequency.setValueAtTime(baseHz, t)
      if (surface === 'water') {
        filt.frequency.exponentialRampToValueAtTime(baseHz * 0.48, t + profile.dur)
      }
      filt.Q.value = profile.q
      const g = ctx.createGain()
      const lvl = profile.level * (0.58 + strength * 0.72)
      g.gain.setValueAtTime(0.0001, t)
      g.gain.linearRampToValueAtTime(lvl, t + 0.006)
      g.gain.exponentialRampToValueAtTime(0.0001, t + profile.dur)
      src.connect(filt)
      filt.connect(g)
      g.connect(pan)
      src.start(t)
      src.stop(t + profile.dur + 0.05)

      if (surface === 'grass') {
        // Subtle dry autumn leaf crinkle layered over cushioned grass brush.
        const flakes = 2 + (Math.random() > 0.45 ? 1 : 0)
        for (let i = 0; i < flakes; i++) {
          const at = t + 0.01 + i * 0.016 + Math.random() * 0.012
          const ls = this.noiseSource()
          const lf = ctx.createBiquadFilter()
          lf.type = 'bandpass'
          lf.frequency.value = 2300 + Math.random() * 1700
          lf.Q.value = 1.4
          const lg = ctx.createGain()
          lg.gain.setValueAtTime(0.0001, at)
          lg.gain.linearRampToValueAtTime(lvl * 0.46 * (1 - i * 0.22), at + 0.005)
          lg.gain.exponentialRampToValueAtTime(0.0001, at + 0.042)
          ls.connect(lf)
          lf.connect(lg)
          lg.connect(pan)
          ls.start(at)
          ls.stop(at + 0.055)
        }
      } else if (surface === 'wood') {
        // Warm hollow timber floorboard resonance under the heel tap.
        const body = ctx.createOscillator()
        body.type = 'triangle'
        const bodyHz = 122 + Math.random() * 28
        body.frequency.setValueAtTime(bodyHz, t)
        body.frequency.exponentialRampToValueAtTime(bodyHz * 0.72, t + 0.075)
        const bg = ctx.createGain()
        bg.gain.setValueAtTime(0.0001, t)
        bg.gain.linearRampToValueAtTime(lvl * 0.72, t + 0.005)
        bg.gain.exponentialRampToValueAtTime(0.0001, t + 0.08)
        body.connect(bg)
        bg.connect(pan)
        body.start(t)
        body.stop(t + 0.095)
      } else if (surface === 'gravel') {
        // Small scattering pebbles trailing behind the heel strike.
        const pebbles = 3 + (strength > 0.55 ? 1 : 0)
        for (let i = 0; i < pebbles; i++) {
          const at = t + 0.012 + i * 0.017 + Math.random() * 0.014
          const ps = this.noiseSource()
          const pf = ctx.createBiquadFilter()
          pf.type = 'highpass'
          pf.frequency.value = 2400 + Math.random() * 2100
          const pg = ctx.createGain()
          pg.gain.setValueAtTime(0.0001, at)
          pg.gain.linearRampToValueAtTime(lvl * (0.52 - i * 0.1), at + 0.004)
          pg.gain.exponentialRampToValueAtTime(0.0001, at + 0.032)
          ps.connect(pf)
          pf.connect(pg)
          pg.connect(pan)
          ps.start(at)
          ps.stop(at + 0.045)
        }
      } else if (surface === 'stone' || surface === 'asphalt') {
        // Short grounded sole thump so hard paths read with subtle weight.
        const thump = ctx.createOscillator()
        thump.type = 'sine'
        const hz = surface === 'stone' ? 520 + Math.random() * 90 : 195 + Math.random() * 35
        thump.frequency.setValueAtTime(hz, t)
        thump.frequency.exponentialRampToValueAtTime(hz * 0.55, t + 0.042)
        const tg = ctx.createGain()
        tg.gain.setValueAtTime(0.0001, t)
        tg.gain.linearRampToValueAtTime(lvl * 0.42, t + 0.004)
        tg.gain.exponentialRampToValueAtTime(0.0001, t + 0.045)
        thump.connect(tg)
        tg.connect(pan)
        thump.start(t)
        thump.stop(t + 0.055)
      } else if (surface === 'water') {
        // Bright shimmering droplet flecks rising off a shallow step.
        for (let i = 0; i < 2; i++) {
          const at = t + 0.025 + i * 0.045 + Math.random() * 0.02
          const drop = ctx.createOscillator()
          drop.type = 'sine'
          const dh = 2100 + Math.random() * 1200
          drop.frequency.setValueAtTime(dh, at)
          drop.frequency.exponentialRampToValueAtTime(dh * 1.18, at + 0.05)
          const dg = ctx.createGain()
          dg.gain.setValueAtTime(0.0001, at)
          dg.gain.linearRampToValueAtTime(lvl * 0.28, at + 0.007)
          dg.gain.exponentialRampToValueAtTime(0.0001, at + 0.055)
          drop.connect(dg)
          dg.connect(pan)
          drop.start(at)
          drop.stop(at + 0.07)
        }
      }
    }, 1, 700)
  }

  /** Deep snow giving way: a soft sink, then the crystalline squeak of it packing down. */
  private crunch(intensity: number, footPan = 0) {
    this.oneShot((t, dest) => {
      const ctx = this.ctx!
      const pan = ctx.createStereoPanner()
      pan.pan.value = footPan
      pan.connect(dest)

      const level = 0.048 + intensity * 0.068
      // Soft initial boot compression before the crisp packing grains.
      const sink = this.noiseSource()
      const sinkFilt = ctx.createBiquadFilter()
      sinkFilt.type = 'bandpass'
      sinkFilt.frequency.value = 280 + Math.random() * 90
      sinkFilt.Q.value = 0.9
      const sg = ctx.createGain()
      sg.gain.setValueAtTime(0.0001, t)
      sg.gain.linearRampToValueAtTime(level * 0.55, t + 0.015)
      sg.gain.exponentialRampToValueAtTime(0.0001, t + 0.09)
      sink.connect(sinkFilt)
      sinkFilt.connect(sg)
      sg.connect(pan)
      sink.start(t)
      sink.stop(t + 0.11)

      const grains = 7 + Math.round(Math.random() * 3)
      for (let i = 0; i < grains; i++) {
        const at = t + 0.018 * i + Math.random() * 0.016
        const src = this.noiseSource()
        const filt = ctx.createBiquadFilter()
        filt.type = 'bandpass'
        filt.Q.value = 1.35
        filt.frequency.value = (i < 3 ? 520 : 1580) * (0.82 + Math.random() * 0.68)
        const g = ctx.createGain()
        g.gain.setValueAtTime(0.0001, at)
        g.gain.linearRampToValueAtTime(level * (1 - (0.75 * i) / grains), at + 0.006)
        g.gain.exponentialRampToValueAtTime(0.0001, at + 0.05)
        src.connect(filt)
        filt.connect(g)
        g.connect(pan)
        src.start(at)
        src.stop(at + 0.07)
      }
    }, 1, 700)
  }

  /**
   * Synchronized road pass for a visible vehicle.
   *
   * Reuses the engine's shared noise buffer, caps concurrent voices, and
   * shapes stereo pan, filter, and low engine tone together. No fetched asset.
   */
  trafficPass(options: TrafficPassOptions = {}): boolean {
    if (
      !this.isRunning()
      || !this.ctx
      || !this.sfxBus
      || !this.noiseBuffer
      || this.activeTrafficPasses >= 2
    ) {
      return false
    }

    const ctx = this.ctx
    const direction = options.direction === -1 ? -1 : 1
    const distance = Math.max(0, Math.min(1, options.distance ?? 0.3))
    const speed = Math.max(0.55, Math.min(1.8, options.speed ?? 1))
    const duration = Math.max(2.2, Math.min(4.8, 3.7 / speed))
    const near = 1 - distance
    const peak = 0.035 + near * 0.055
    const t = ctx.currentTime

    const source = this.noiseSource()
    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.Q.value = 0.82
    filter.frequency.setValueAtTime(150 + speed * 55, t)
    filter.frequency.linearRampToValueAtTime(470 + speed * 150, t + duration * 0.46)
    filter.frequency.exponentialRampToValueAtTime(135, t + duration)

    const envelope = ctx.createGain()
    envelope.gain.setValueAtTime(0.0001, t)
    envelope.gain.linearRampToValueAtTime(peak * 0.18, t + duration * 0.12)
    envelope.gain.linearRampToValueAtTime(peak, t + duration * 0.48)
    envelope.gain.exponentialRampToValueAtTime(0.0001, t + duration)

    const pan = ctx.createStereoPanner()
    pan.pan.setValueAtTime(-0.82 * direction, t)
    pan.pan.linearRampToValueAtTime(0.82 * direction, t + duration)

    const engine = ctx.createOscillator()
    engine.type = 'triangle'
    engine.frequency.setValueAtTime(54 * speed, t)
    engine.frequency.linearRampToValueAtTime(76 * speed, t + duration * 0.46)
    engine.frequency.exponentialRampToValueAtTime(48, t + duration)
    const engineGain = ctx.createGain()
    engineGain.gain.setValueAtTime(0.0001, t)
    engineGain.gain.linearRampToValueAtTime(peak * 0.22, t + duration * 0.45)
    engineGain.gain.exponentialRampToValueAtTime(0.0001, t + duration)

    source.connect(filter)
    filter.connect(envelope)
    envelope.connect(pan)
    engine.connect(engineGain)
    engineGain.connect(pan)
    pan.connect(this.sfxBus)

    this.activeTrafficPasses += 1
    let cleaned = false
    const cleanup = () => {
      if (cleaned) return
      cleaned = true
      this.activeTrafficPasses = Math.max(0, this.activeTrafficPasses - 1)
      this.trafficStops.delete(stop)
      for (const node of [source, filter, envelope, engine, engineGain, pan]) {
        try { node.disconnect() } catch { /* already disconnected */ }
      }
    }
    const stop = () => {
      try { source.stop() } catch { /* already stopped */ }
      try { engine.stop() } catch { /* already stopped */ }
      cleanup()
    }
    this.trafficStops.add(stop)
    source.onended = cleanup

    source.start(t)
    engine.start(t)
    source.stop(t + duration + 0.04)
    engine.stop(t + duration + 0.04)
    return true
  }

  /**
   * A far-off storm heard after the light reaches us.
   *
   * The mountain scene owns the delay and sometimes chooses silence. This method
   * only shapes the sound once that delayed arrival is due: a soft low-frequency
   * front followed by a longer, filtered tail. It never schedules a repeating
   * timer, so leaving the scene cannot strand a storm process behind.
   */
  distantThunder(distance = 0.76) {
    if (!this.isRunning() || !this.ctx) return
    const far = Math.max(0, Math.min(1, distance))
    const level = 0.11 * (1 - far * 0.58)

    this.oneShot((t, dest) => {
      const ctx = this.ctx!
      const noise = this.noiseSource()
      const low = ctx.createBiquadFilter()
      low.type = 'lowpass'
      low.frequency.setValueAtTime(185, t)
      low.frequency.exponentialRampToValueAtTime(62, t + 4.8)
      low.Q.value = 0.58

      const envelope = ctx.createGain()
      envelope.gain.setValueAtTime(0.0001, t)
      envelope.gain.linearRampToValueAtTime(level * 0.34, t + 0.18)
      envelope.gain.linearRampToValueAtTime(level, t + 0.72)
      envelope.gain.exponentialRampToValueAtTime(0.0001, t + 5.2)

      const rumble = ctx.createOscillator()
      rumble.type = 'sine'
      rumble.frequency.setValueAtTime(43, t)
      rumble.frequency.exponentialRampToValueAtTime(29, t + 4.6)
      const rumbleGain = ctx.createGain()
      rumbleGain.gain.setValueAtTime(0.0001, t)
      rumbleGain.gain.linearRampToValueAtTime(level * 0.24, t + 0.55)
      rumbleGain.gain.exponentialRampToValueAtTime(0.0001, t + 4.8)

      const pan = ctx.createStereoPanner()
      pan.pan.value = (Math.random() - 0.5) * 0.28

      noise.connect(low)
      low.connect(envelope)
      envelope.connect(pan)
      rumble.connect(rumbleGain)
      rumbleGain.connect(pan)
      pan.connect(dest)

      noise.start(t)
      rumble.start(t)
      noise.stop(t + 5.3)
      rumble.stop(t + 4.9)
    }, 1, 6200)
  }

  /** Short shaped tones for interactions and UI. */
  cue(name: CueKind) {
    if (!this.isRunning() || !this.ctx) return
    const ctx = this.ctx

    const tone = (
      hz: number,
      dur: number,
      level: number,
      type: OscillatorType,
      delay = 0,
      slideTo?: number,
    ) => {
      this.oneShot((t0, dest) => {
        const t = t0 + delay
        const o = ctx.createOscillator()
        o.type = type
        o.frequency.setValueAtTime(hz, t)
        if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur)
        const g = ctx.createGain()
        g.gain.setValueAtTime(0.0001, t)
        g.gain.exponentialRampToValueAtTime(level, t + 0.012)
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
        o.connect(g)
        g.connect(dest)
        const send = ctx.createGain()
        send.gain.value = 0.6
        g.connect(send)
        send.connect(this.reverbSend!)
        o.start(t)
        o.stop(t + dur + 0.05)
      })
    }

    /** Crisp crystalline sparkle shimmer — airy harmonic glints spread softly in stereo. */
    const sparkle = (midis: number[], level: number, stepSec = 0.068, delay = 0) => {
      this.oneShot((t0, dest) => {
        midis.forEach((midi, i) => {
          const t = t0 + delay + i * stepSec
          const dur = 1.15 + i * 0.22
          const f = note(midi)
          const o1 = ctx.createOscillator()
          o1.type = 'sine'
          o1.frequency.setValueAtTime(f, t)
          const o2 = ctx.createOscillator()
          o2.type = 'sine'
          o2.frequency.setValueAtTime(f * 2.003, t)
          const g = ctx.createGain()
          const g2 = ctx.createGain()
          const peak = Math.max(0.0003, level * (1 - i * 0.14))
          g.gain.setValueAtTime(0.0001, t)
          g.gain.exponentialRampToValueAtTime(peak, t + 0.008)
          g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
          g2.gain.value = 0.22
          const pan = ctx.createStereoPanner()
          const spread = midis.length > 1 ? (i / (midis.length - 1)) * 2 - 1 : 0
          pan.pan.value = spread * 0.45
          o1.connect(g)
          o2.connect(g2)
          g2.connect(g)
          g.connect(pan)
          pan.connect(dest)
          const send = ctx.createGain()
          send.gain.value = 0.72
          g.connect(send)
          send.connect(this.reverbSend!)
          o1.start(t)
          o2.start(t)
          o1.stop(t + dur + 0.05)
          o2.stop(t + dur + 0.05)
        })
      }, 1, 4000)
    }

    const thud = (hz: number, dur: number, level: number, delay = 0) => {
      this.oneShot((t0, dest) => {
        const t = t0 + delay
        const src = this.noiseSource()
        const filt = ctx.createBiquadFilter()
        filt.type = 'lowpass'
        filt.frequency.setValueAtTime(hz, t)
        filt.frequency.exponentialRampToValueAtTime(hz * 0.4, t + dur)
        const g = ctx.createGain()
        g.gain.setValueAtTime(0, t)
        g.gain.linearRampToValueAtTime(level, t + 0.008)
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
        src.connect(filt)
        filt.connect(g)
        g.connect(dest)
        src.start(t)
        src.stop(t + dur + 0.05)
      })
    }

    /** A short breath of filtered noise: knives, crumbs, sugar. */
    const scrape = (hz: number, dur: number, level: number, delay = 0) => {
      this.oneShot((t0, dest) => {
        const t = t0 + delay
        const src = this.noiseSource()
        const filt = ctx.createBiquadFilter()
        filt.type = 'bandpass'
        filt.Q.value = 1.8
        filt.frequency.setValueAtTime(hz * 0.8, t)
        filt.frequency.linearRampToValueAtTime(hz * 1.2, t + dur)
        const g = ctx.createGain()
        g.gain.setValueAtTime(0, t)
        g.gain.linearRampToValueAtTime(level, t + dur * 0.35)
        g.gain.linearRampToValueAtTime(0, t + dur)
        src.connect(filt)
        filt.connect(g)
        g.connect(dest)
        src.start(t)
        src.stop(t + dur + 0.03)
      })
    }

    switch (name) {
      case 'memory':
        // A small rising figure — the Peach motif compressed into three notes,
        // crowned with a soft crystalline shimmer halo.
        tone(note(72), 1.6, 0.075, 'sine')
        tone(note(76), 1.5, 0.06, 'sine', 0.13)
        tone(note(79), 2.4, 0.055, 'sine', 0.27)
        sparkle([84, 88, 91, 96], 0.022, 0.072, 0.24)
        break
      case 'constellation':
        tone(note(69), 2.6, 0.06, 'sine')
        tone(note(76), 2.6, 0.05, 'sine', 0.18)
        tone(note(81), 3.2, 0.045, 'sine', 0.36)
        sparkle([88, 93, 96], 0.02, 0.095, 0.34)
        break
      case 'reveal':
        tone(note(64), 2.8, 0.05, 'triangle')
        tone(note(71), 3.0, 0.04, 'sine', 0.22)
        sparkle([83, 88, 95], 0.018, 0.09, 0.28)
        break
      case 'ui':
        tone(note(84), 0.09, 0.03, 'sine')
        break
      case 'uiConfirm':
        tone(note(81), 0.14, 0.04, 'sine')
        tone(note(88), 0.2, 0.03, 'sine', 0.06)
        sparkle([93], 0.012, 0.05, 0.08)
        break
      case 'uiBack':
        tone(note(76), 0.16, 0.035, 'sine', 0, note(69))
        break
      case 'journal':
        thud(2600, 0.26, 0.05)
        break
      case 'chime':
        tone(note(83), 2.4, 0.048, 'sine')
        sparkle([90, 95], 0.019, 0.075, 0.055)
        break
      case 'bell':
        tone(note(67), 3.4, 0.07, 'sine')
        tone(note(74), 3.0, 0.03, 'sine', 0.02)
        sparkle([86], 0.014, 0.06, 0.04)
        break
      case 'water':
        thud(1400, 0.42, 0.055)
        tone(2150, 0.09, 0.014, 'sine', 0.04, 2520)
        tone(2640, 0.08, 0.011, 'sine', 0.12, 3040)
        break
      case 'doorOpen':
        thud(700, 0.5, 0.05)
        tone(note(50), 0.4, 0.02, 'sine', 0.05)
        break
      case 'doorCreak': {
        // Resonant wooden hinge/grain stick-slip creak (~1.2s).
        this.oneShot((t, dest) => {
          // Subtle initial latch click
          if (this.noiseBuffer) {
            const clickSrc = this.noiseSource()
            const clickFilt = ctx.createBiquadFilter()
            clickFilt.type = 'bandpass'
            clickFilt.frequency.value = 980
            clickFilt.Q.value = 2.0
            const cg = ctx.createGain()
            cg.gain.setValueAtTime(0.0001, t)
            cg.gain.linearRampToValueAtTime(0.032, t + 0.004)
            cg.gain.exponentialRampToValueAtTime(0.0001, t + 0.035)
            clickSrc.connect(clickFilt)
            clickFilt.connect(cg)
            cg.connect(dest)
            clickSrc.start(t)
            clickSrc.stop(t + 0.045)
          }

          const dur = 1.2
          const osc = ctx.createOscillator()
          osc.type = 'sawtooth'
          osc.frequency.setValueAtTime(182, t + 0.02)
          osc.frequency.linearRampToValueAtTime(244, t + 0.42)
          osc.frequency.linearRampToValueAtTime(196, t + 0.85)
          osc.frequency.linearRampToValueAtTime(164, t + dur)

          // Stick-slip pitch & gain wobble
          const lfo = ctx.createOscillator()
          lfo.type = 'triangle'
          lfo.frequency.setValueAtTime(14, t + 0.02)
          lfo.frequency.linearRampToValueAtTime(8.5, t + dur)
          const lfoPitch = ctx.createGain()
          lfoPitch.gain.value = 18
          lfo.connect(lfoPitch)
          lfoPitch.connect(osc.frequency)

          const woodBody = ctx.createBiquadFilter()
          woodBody.type = 'bandpass'
          woodBody.frequency.setValueAtTime(380, t + 0.02)
          woodBody.frequency.linearRampToValueAtTime(560, t + 0.5)
          woodBody.frequency.linearRampToValueAtTime(330, t + dur)
          woodBody.Q.value = 2.4

          const softCap = ctx.createBiquadFilter()
          softCap.type = 'lowpass'
          softCap.frequency.value = 980

          const env = ctx.createGain()
          env.gain.setValueAtTime(0.0001, t + 0.02)
          env.gain.linearRampToValueAtTime(0.045, t + 0.14)
          env.gain.setValueAtTime(0.04, t + 0.45)
          env.gain.linearRampToValueAtTime(0.048, t + 0.72)
          env.gain.exponentialRampToValueAtTime(0.0001, t + dur)

          const lfoAmp = ctx.createGain()
          lfoAmp.gain.value = 0.015
          lfo.connect(lfoAmp)
          lfoAmp.connect(env.gain)

          osc.connect(woodBody)
          woodBody.connect(softCap)
          softCap.connect(env)
          env.connect(dest)
          if (this.reverbSend) {
            const send = ctx.createGain()
            send.gain.value = 0.35
            env.connect(send)
            send.connect(this.reverbSend)
          }
          osc.start(t + 0.02)
          lfo.start(t + 0.02)
          osc.stop(t + dur + 0.04)
          lfo.stop(t + dur + 0.04)

          // Discrete wooden grain stick-slip impulses along the swing
          const grainTimes = [0.16, 0.31, 0.49, 0.68, 0.9]
          grainTimes.forEach((gt, idx) => {
            const at = t + gt
            const go = ctx.createOscillator()
            go.type = 'triangle'
            const base = 310 + idx * 24 - (idx % 2) * 35
            go.frequency.setValueAtTime(base, at)
            go.frequency.exponentialRampToValueAtTime(base * 0.78, at + 0.085)
            const gg = ctx.createGain()
            gg.gain.setValueAtTime(0.0001, at)
            gg.gain.linearRampToValueAtTime(0.018, at + 0.008)
            gg.gain.exponentialRampToValueAtTime(0.0001, at + 0.09)
            go.connect(gg)
            gg.connect(dest)
            go.start(at)
            go.stop(at + 0.1)
          })
        }, 1, 2000)
        break
      }
      case 'doorClose': {
        // Rich solid wooden door thud + brass latch click.
        this.oneShot((t, dest) => {
          // Low timber body impact
          const body = ctx.createOscillator()
          body.type = 'sine'
          body.frequency.setValueAtTime(118, t)
          body.frequency.exponentialRampToValueAtTime(44, t + 0.18)
          const bg = ctx.createGain()
          bg.gain.setValueAtTime(0.0001, t)
          bg.gain.linearRampToValueAtTime(0.095, t + 0.006)
          bg.gain.exponentialRampToValueAtTime(0.0001, t + 0.22)
          body.connect(bg)
          bg.connect(dest)
          body.start(t)
          body.stop(t + 0.25)

          // Warm wood panel thud
          const panel = ctx.createOscillator()
          panel.type = 'triangle'
          panel.frequency.setValueAtTime(215, t)
          panel.frequency.exponentialRampToValueAtTime(92, t + 0.13)
          const pg = ctx.createGain()
          pg.gain.setValueAtTime(0.0001, t)
          pg.gain.linearRampToValueAtTime(0.045, t + 0.005)
          pg.gain.exponentialRampToValueAtTime(0.0001, t + 0.14)
          panel.connect(pg)
          pg.connect(dest)
          panel.start(t)
          panel.stop(t + 0.16)

          if (this.noiseBuffer) {
            const air = this.noiseSource()
            const airFilt = ctx.createBiquadFilter()
            airFilt.type = 'lowpass'
            airFilt.frequency.setValueAtTime(380, t)
            airFilt.frequency.exponentialRampToValueAtTime(110, t + 0.24)
            const ag = ctx.createGain()
            ag.gain.setValueAtTime(0.0001, t)
            ag.gain.linearRampToValueAtTime(0.085, t + 0.008)
            ag.gain.exponentialRampToValueAtTime(0.0001, t + 0.26)
            air.connect(airFilt)
            airFilt.connect(ag)
            ag.connect(dest)
            air.start(t)
            air.stop(t + 0.28)

            // Crisp brass latch click ~55ms after door meets frame
            const lt = t + 0.055
            const latch = this.noiseSource()
            const latchFilt = ctx.createBiquadFilter()
            latchFilt.type = 'bandpass'
            latchFilt.frequency.setValueAtTime(1450, lt)
            latchFilt.frequency.exponentialRampToValueAtTime(860, lt + 0.032)
            latchFilt.Q.value = 2.2
            const lg = ctx.createGain()
            lg.gain.setValueAtTime(0.0001, lt)
            lg.gain.linearRampToValueAtTime(0.038, lt + 0.003)
            lg.gain.exponentialRampToValueAtTime(0.0001, lt + 0.036)
            latch.connect(latchFilt)
            latchFilt.connect(lg)
            lg.connect(dest)
            latch.start(lt)
            latch.stop(lt + 0.05)

            const ping = ctx.createOscillator()
            ping.type = 'sine'
            ping.frequency.setValueAtTime(1260, lt)
            ping.frequency.exponentialRampToValueAtTime(740, lt + 0.03)
            const png = ctx.createGain()
            png.gain.setValueAtTime(0.0001, lt)
            png.gain.linearRampToValueAtTime(0.022, lt + 0.003)
            png.gain.exponentialRampToValueAtTime(0.0001, lt + 0.035)
            ping.connect(png)
            png.connect(dest)
            ping.start(lt)
            ping.stop(lt + 0.045)
          }
        }, 1, 900)
        break
      }
      case 'fireCrackle': {
        // Warm soft hearth wood-fire pop & ember crackle.
        this.oneShot((t, dest) => {
          if (!this.noiseBuffer) return
          const pan = ctx.createStereoPanner()
          pan.pan.value = (Math.random() - 0.5) * 0.35
          pan.connect(dest)

          // Soft low ember wood pop
          const pop = this.noiseSource()
          const popFilt = ctx.createBiquadFilter()
          popFilt.type = 'bandpass'
          popFilt.frequency.value = 210 + Math.random() * 110
          popFilt.Q.value = 1.2
          const pg = ctx.createGain()
          pg.gain.setValueAtTime(0.0001, t)
          pg.gain.linearRampToValueAtTime(0.044, t + 0.006)
          pg.gain.exponentialRampToValueAtTime(0.0001, t + 0.11)
          pop.connect(popFilt)
          popFilt.connect(pg)
          pg.connect(pan)
          pop.start(t)
          pop.stop(t + 0.13)

          // Warm hearth breath puff
          const glow = this.noiseSource()
          const glowFilt = ctx.createBiquadFilter()
          glowFilt.type = 'lowpass'
          glowFilt.frequency.value = 380
          const gg = ctx.createGain()
          gg.gain.setValueAtTime(0.0001, t)
          gg.gain.linearRampToValueAtTime(0.024, t + 0.04)
          gg.gain.exponentialRampToValueAtTime(0.0001, t + 0.22)
          glow.connect(glowFilt)
          glowFilt.connect(gg)
          gg.connect(pan)
          glow.start(t)
          glow.stop(t + 0.24)

          // Gentle warm snaps (strictly <= 1850 Hz to stay cozy, never harsh static)
          const snaps = 3 + Math.floor(Math.random() * 2)
          for (let i = 0; i < snaps; i++) {
            const at = t + i * (0.04 + Math.random() * 0.06)
            const s = this.noiseSource()
            const sf = ctx.createBiquadFilter()
            sf.type = 'bandpass'
            sf.frequency.value = 780 + Math.random() * 980
            sf.Q.value = 1.5
            const sg = ctx.createGain()
            sg.gain.setValueAtTime(0.0001, at)
            sg.gain.linearRampToValueAtTime(0.028 + Math.random() * 0.018, at + 0.003)
            sg.gain.exponentialRampToValueAtTime(0.0001, at + 0.026 + Math.random() * 0.025)
            s.connect(sf)
            sf.connect(sg)
            sg.connect(pan)
            s.start(at)
            s.stop(at + 0.07)
          }
        }, 1, 800)
        break
      }
      case 'bookPickup': {
        // Soft hardcover lift & paper page rustle.
        this.oneShot((t, dest) => {
          // Warm shelf/cloth cover lift
          const lift = ctx.createOscillator()
          lift.type = 'triangle'
          lift.frequency.setValueAtTime(168, t)
          lift.frequency.exponentialRampToValueAtTime(102, t + 0.075)
          const lg = ctx.createGain()
          lg.gain.setValueAtTime(0.0001, t)
          lg.gain.linearRampToValueAtTime(0.032, t + 0.006)
          lg.gain.exponentialRampToValueAtTime(0.0001, t + 0.085)
          lift.connect(lg)
          lg.connect(dest)
          lift.start(t)
          lift.stop(t + 0.1)

          if (!this.noiseBuffer) return
          // Soft cloth cover brush
          const cover = this.noiseSource()
          const cf = ctx.createBiquadFilter()
          cf.type = 'lowpass'
          cf.frequency.value = 460
          const cg = ctx.createGain()
          cg.gain.setValueAtTime(0.0001, t)
          cg.gain.linearRampToValueAtTime(0.042, t + 0.02)
          cg.gain.exponentialRampToValueAtTime(0.0001, t + 0.11)
          cover.connect(cf)
          cf.connect(cg)
          cg.connect(dest)
          cover.start(t)
          cover.stop(t + 0.13)

          // Two gentle paper page rustles
          ;[
            { delay: 0.055, hz: 1120, dur: 0.11, level: 0.028 },
            { delay: 0.16, hz: 1460, dur: 0.14, level: 0.022 },
          ].forEach(({ delay, hz, dur, level }) => {
            const at = t + delay
            const page = this.noiseSource()
            const pf = ctx.createBiquadFilter()
            pf.type = 'bandpass'
            pf.frequency.setValueAtTime(hz * 0.85, at)
            pf.frequency.linearRampToValueAtTime(hz * 1.15, at + dur)
            pf.Q.value = 1.15
            const pg = ctx.createGain()
            pg.gain.setValueAtTime(0.0001, at)
            pg.gain.linearRampToValueAtTime(level, at + dur * 0.3)
            pg.gain.exponentialRampToValueAtTime(0.0001, at + dur)
            page.connect(pf)
            pf.connect(pg)
            pg.connect(dest)
            page.start(at)
            page.stop(at + dur + 0.03)
          })
        }, 1, 700)
        break
      }
      case 'swingCreak': {
        // Gentle metal chain pendulum creak.
        this.oneShot((t, dest) => {
          const dur = 0.44
          const pan = ctx.createStereoPanner()
          pan.pan.value = (Math.random() - 0.5) * 0.3
          pan.connect(dest)

          // Soft iron pivot creak
          const pivot = ctx.createOscillator()
          pivot.type = 'triangle'
          const base = 640 + Math.random() * 140
          pivot.frequency.setValueAtTime(base, t)
          pivot.frequency.linearRampToValueAtTime(base * 1.22, t + dur * 0.45)
          pivot.frequency.linearRampToValueAtTime(base * 0.94, t + dur)

          const pf = ctx.createBiquadFilter()
          pf.type = 'bandpass'
          pf.frequency.value = 980
          pf.Q.value = 1.8

          const pg = ctx.createGain()
          pg.gain.setValueAtTime(0.0001, t)
          pg.gain.linearRampToValueAtTime(0.022, t + 0.05)
          pg.gain.linearRampToValueAtTime(0.016, t + dur * 0.6)
          pg.gain.exponentialRampToValueAtTime(0.0001, t + dur)

          pivot.connect(pf)
          pf.connect(pg)
          pg.connect(pan)
          pivot.start(t)
          pivot.stop(t + dur + 0.03)

          // Subtle chain-link glints
          ;[0.02, 0.14].forEach((delay, idx) => {
            const at = t + delay
            const link = ctx.createOscillator()
            link.type = 'sine'
            link.frequency.setValueAtTime(1920 + idx * 420 + Math.random() * 180, at)
            const lg = ctx.createGain()
            lg.gain.setValueAtTime(0.0001, at)
            lg.gain.linearRampToValueAtTime(0.012, at + 0.004)
            lg.gain.exponentialRampToValueAtTime(0.0001, at + 0.055)
            link.connect(lg)
            lg.connect(pan)
            link.start(at)
            link.stop(at + 0.065)
          })
        }, 1, 800)
        break
      }
      case 'heartbeat': {
        // Soft low double-pulse heartbeat + warm breath swell.
        this.oneShot((t, dest) => {
          const pulse = (at: number, fStart: number, fEnd: number, dur: number, level: number) => {
            const o = ctx.createOscillator()
            o.type = 'sine'
            o.frequency.setValueAtTime(fStart, at)
            o.frequency.exponentialRampToValueAtTime(fEnd, at + dur)
            const g = ctx.createGain()
            g.gain.setValueAtTime(0.0001, at)
            g.gain.linearRampToValueAtTime(level, at + 0.014)
            g.gain.exponentialRampToValueAtTime(0.0001, at + dur)
            o.connect(g)
            g.connect(dest)
            o.start(at)
            o.stop(at + dur + 0.03)

            if (this.noiseBuffer) {
              const n = this.noiseSource()
              const nf = ctx.createBiquadFilter()
              nf.type = 'lowpass'
              nf.frequency.value = 145
              const ng = ctx.createGain()
              ng.gain.setValueAtTime(0.0001, at)
              ng.gain.linearRampToValueAtTime(level * 0.55, at + 0.012)
              ng.gain.exponentialRampToValueAtTime(0.0001, at + dur * 0.85)
              n.connect(nf)
              nf.connect(ng)
              ng.connect(dest)
              n.start(at)
              n.stop(at + dur + 0.02)
            }
          }

          pulse(t, 66, 40, 0.14, 0.088)
          pulse(t + 0.24, 74, 44, 0.12, 0.066)

          // Warm breath swell wrapping the beat
          if (this.noiseBuffer) {
            const breathSrc = this.noiseSource()
            const bf = ctx.createBiquadFilter()
            bf.type = 'bandpass'
            bf.frequency.setValueAtTime(300, t)
            bf.frequency.linearRampToValueAtTime(440, t + 0.42)
            bf.frequency.linearRampToValueAtTime(280, t + 0.88)
            bf.Q.value = 0.85
            const bg = ctx.createGain()
            bg.gain.setValueAtTime(0.0001, t)
            bg.gain.linearRampToValueAtTime(0.016, t + 0.32)
            bg.gain.exponentialRampToValueAtTime(0.0001, t + 0.88)
            breathSrc.connect(bf)
            bf.connect(bg)
            bg.connect(dest)
            breathSrc.start(t)
            breathSrc.stop(t + 0.92)
          }
        }, 1, 1300)
        break
      }
      case 'carDoor':
        thud(260, 0.34, 0.1)
        tone(note(38), 0.3, 0.03, 'sine', 0.02)
        break
      case 'bark': {
        // Two short falling barks. Voiced with a triangle so it reads as an
        // animal rather than a UI blip, and detuned on the second so it is a
        // dog barking twice and not a sample played twice.
        tone(320, 0.1, 0.07, 'triangle', 0, 190)
        tone(296, 0.09, 0.055, 'triangle', 0.17, 176)
        thud(900, 0.09, 0.03)
        break
      }
      case 'purr': {
        // A purr is amplitude modulation, not a pitch. A low sine under a
        // ~24 Hz tremolo is close enough and costs two nodes.
        tone(58, 1.9, 0.05, 'sine')
        tone(87, 1.7, 0.022, 'sine', 0.04)
        for (let i = 0; i < 12; i++) tone(64, 0.05, 0.028, 'sine', i * 0.075)
        break
      }
      case 'bloom': {
        // A flower opening as she passes. Four notes of a pentatonic figure,
        // picked from a small set so a walk through a meadow sounds like a phrase
        // being played rather than the same chime over and over. Quiet enough to
        // sit under the ambience — several can overlap without turning to mud.
        const figures = [
          [76, 79, 83, 88],
          [72, 76, 81, 84],
          [79, 83, 86, 91],
          [74, 78, 81, 86],
        ]
        const f = figures[Math.floor(Math.random() * figures.length)]
        f.forEach((n, i) => tone(note(n), 1.1 - i * 0.12, 0.022 - i * 0.003, 'sine', i * 0.055))
        sparkle([f[f.length - 1] + 12], 0.011, 0.05, 0.18)
        break
      }
      case 'slice':
        // Four strokes of a serrated knife through a crust.
        for (let i = 0; i < 4; i++) scrape(i % 2 ? 2100 : 1700, 0.15, 0.06, i * 0.2)
        break
      case 'lever':
        thud(1800, 0.05, 0.12)
        tone(170, 0.12, 0.07, 'triangle', 0.03, 90)
        break
      case 'pop':
        thud(1500, 0.07, 0.16)
        tone(2093, 1.5, 0.06, 'sine', 0.02)
        tone(3136, 1.1, 0.025, 'sine', 0.02)
        break
      case 'spread':
        scrape(1250, 0.3, 0.05)
        break
      case 'shake':
        scrape(5200, 0.08, 0.04)
        scrape(6100, 0.06, 0.025, 0.09)
        break
      case 'crunch':
        for (let i = 0; i < 9; i++) scrape(1300 + Math.random() * 2600, 0.035, 0.12 - i * 0.009, i * 0.026)
        break
      case 'plate':
        tone(1870, 0.35, 0.035, 'sine')
        tone(2990, 0.2, 0.018, 'sine')
        thud(700, 0.06, 0.06)
        break
      case 'pet':
        thud(900, 0.34, 0.03)
        break
    }
  }

  /** Warms a personal recording's fetch/decode cache without starting it. */
  async preloadOptional(url: string | null): Promise<boolean> {
    if (!url || !this.started || !this.ctx) return false
    return Boolean(await this.loadOptionalFile(url))
  }

  /**
   * Plays one keyed personal recording.
   *
   * Repeated calls made by StrictMode, a trigger, or an impatient replay share
   * the same in-flight request or active source instead of restarting it.
   */
  playOptional(
    url: string | null,
    bus: 'music' | 'sfx' = 'music',
    options: OptionalPlaybackOptions = {},
  ): Promise<boolean> {
    if (!url || !this.started || !this.ctx) return Promise.resolve(false)

    const key = `${bus}:${url}`
    let listeners = this.optionalEndListeners.get(key)
    if (!listeners) {
      listeners = new Set()
      this.optionalEndListeners.set(key, listeners)
    }
    if (options.onEnded) listeners.add(options.onEnded)

    if (this.optionalLayers.has(key)) return Promise.resolve(true)
    const existing = this.optionalInFlight.get(key)
    if (existing) return existing

    const generation = this.playbackGeneration
    const keyGen = this.optionalGen.get(key) ?? 0
    const listenerSet = listeners
    let pending!: Promise<boolean>
    pending = (async () => {
      const buf = await this.loadOptionalFile(url)
      if (
        !buf
        || generation !== this.playbackGeneration
        || keyGen !== (this.optionalGen.get(key) ?? 0)
        || !this.ctx
        || (bus === 'music' ? !this.musicBus : !this.sfxBus)
      ) {
        return false
      }

      // Another request can only win after a lifecycle reset. Never stack it.
      if (this.optionalLayers.has(key)) return true

      const busNode = bus === 'music' ? this.musicBus! : this.sfxBus!
      const brokenMusicBox = Boolean(options.brokenMusicBox)
      let dest: AudioNode = busNode
      let radioChain: RadioChain | null = null
      let fryGate: GainNode | null = null
      if (options.radio || brokenMusicBox) {
        const filter = this.ctx.createBiquadFilter()
        filter.type = 'lowpass'
        filter.Q.value = brokenMusicBox ? 0.85 : 0.7
        const radioGain = this.ctx.createGain()
        filter.connect(radioGain)
        radioGain.connect(busNode)
        // A dedicated, wetter reverb tail so the song reads as playing out
        // across a large night-time space rather than dry in the mix. This is
        // on top of the bus's own send, and it is tapped after the proximity
        // filter, so the hall opens up as she walks toward the car and is at
        // its fullest once she is sitting inside it.
        const reverbSend = this.ctx.createGain()
        reverbSend.gain.value = brokenMusicBox ? 0.52 : 0.6
        radioGain.connect(reverbSend)
        if (this.reverbSend) reverbSend.connect(this.reverbSend)

        const extraNodes: AudioNode[] = []
        let entryNode: AudioNode = filter
        if (brokenMusicBox) {
          const inputSplit = this.ctx.createGain()
          const sumNode = this.ctx.createGain()
          sumNode.connect(filter)

          // Low fundamental body path (< 310 Hz)
          const bodyLp = this.ctx.createBiquadFilter()
          bodyLp.type = 'lowpass'
          bodyLp.frequency.value = 310
          bodyLp.Q.value = 0.75
          const bodyGain = this.ctx.createGain()
          bodyGain.gain.value = 0.72
          inputSplit.connect(bodyLp)
          bodyLp.connect(bodyGain)
          bodyGain.connect(sumNode)

          // Vocal-fried / machine formant path (320-4300 Hz)
          const vocalHp = this.ctx.createBiquadFilter()
          vocalHp.type = 'highpass'
          vocalHp.frequency.value = 320
          vocalHp.Q.value = 0.85

          const vocalPreFocus = this.ctx.createBiquadFilter()
          vocalPreFocus.type = 'peaking'
          vocalPreFocus.frequency.value = 1350
          vocalPreFocus.Q.value = 1.1
          vocalPreFocus.gain.value = 5.5

          fryGate = this.ctx.createGain()
          fryGate.gain.value = 0.54

          const shaperDrive = this.ctx.createGain()
          shaperDrive.gain.value = 2.35

          const vocalShaper = this.ctx.createWaveShaper()
          vocalShaper.curve = this.getVocalFryMachineCurve()
          vocalShaper.oversample = '2x'

          const formant1 = this.ctx.createBiquadFilter()
          formant1.type = 'peaking'
          formant1.frequency.value = 980
          formant1.Q.value = 4.2
          formant1.gain.value = 6.5

          const formant2 = this.ctx.createBiquadFilter()
          formant2.type = 'peaking'
          formant2.frequency.value = 2380
          formant2.Q.value = 4.5
          formant2.gain.value = 7.0

          const vocalTameLp = this.ctx.createBiquadFilter()
          vocalTameLp.type = 'lowpass'
          vocalTameLp.frequency.value = 4300
          vocalTameLp.Q.value = 0.9

          const vocalOutGain = this.ctx.createGain()
          vocalOutGain.gain.value = 0.68

          inputSplit.connect(vocalHp)
          vocalHp.connect(vocalPreFocus)
          vocalPreFocus.connect(fryGate)
          fryGate.connect(shaperDrive)
          shaperDrive.connect(vocalShaper)
          vocalShaper.connect(formant1)
          formant1.connect(formant2)
          formant2.connect(vocalTameLp)
          vocalTameLp.connect(vocalOutGain)
          vocalOutGain.connect(sumNode)

          extraNodes.push(
            inputSplit,
            sumNode,
            bodyLp,
            bodyGain,
            vocalHp,
            vocalPreFocus,
            fryGate,
            shaperDrive,
            vocalShaper,
            formant1,
            formant2,
            vocalTameLp,
            vocalOutGain,
          )
          entryNode = inputSplit
        }

        radioChain = {
          filter,
          gain: radioGain,
          reverbSend,
          brokenMusicBox,
          extraNodes,
        }
        this.radioChains.set(key, radioChain)
        const initialProximity = options.radio ? (this.radioProximity.get(key) ?? 0) : 1
        this.applyRadioProximity(key, initialProximity, 0)
        dest = entryNode
      }
      let layer!: Layer
      layer = this.playBuffer(buf, dest, options.loop ?? false, () => {
        if (this.optionalLayers.get(key) !== layer) return
        this.optionalLayers.delete(key)
        this.teardownRadioChain(key)
        const currentListeners = this.optionalEndListeners.get(key)
        this.optionalEndListeners.delete(key)
        currentListeners?.forEach((listener) => {
          try { listener() } catch { /* optional media never breaks scene flow */ }
        })
      })

      if (brokenMusicBox && radioChain && this.ctx && layer.source) {
        const ctx = this.ctx
        const src = layer.source
        const now = ctx.currentTime
        const BASE_RATE = 0.8
        src.playbackRate.value = BASE_RATE

        // Wow (0.34 Hz, +-0.008) + machine vocal-tremor FM (31 Hz, +-0.013) onto playbackRate.
        const wowOsc = ctx.createOscillator()
        wowOsc.type = 'sine'
        wowOsc.frequency.value = 0.34
        const wowGain = ctx.createGain()
        wowGain.gain.value = 0.008
        wowOsc.connect(wowGain)
        wowGain.connect(src.playbackRate)

        const flutterOsc = ctx.createOscillator()
        flutterOsc.type = 'triangle'
        flutterOsc.frequency.value = 31
        const flutterGain = ctx.createGain()
        flutterGain.gain.value = 0.013
        flutterOsc.connect(flutterGain)
        flutterGain.connect(src.playbackRate)

        wowOsc.start(now)
        flutterOsc.start(now)
        radioChain.extraNodes?.push(wowOsc, wowGain, flutterOsc, flutterGain)

        const stopOscs: AudioScheduledSourceNode[] = [wowOsc, flutterOsc]
        if (fryGate) {
          const fryOsc = ctx.createOscillator()
          fryOsc.type = 'sawtooth'
          fryOsc.frequency.value = 62
          const fryDepth = ctx.createGain()
          fryDepth.gain.value = 0.46
          fryOsc.connect(fryDepth)
          fryDepth.connect(fryGate.gain)

          const fryDriftOsc = ctx.createOscillator()
          fryDriftOsc.type = 'sine'
          fryDriftOsc.frequency.value = 0.42
          const fryDriftGain = ctx.createGain()
          fryDriftGain.gain.value = 7.5
          fryDriftOsc.connect(fryDriftGain)
          fryDriftGain.connect(fryOsc.frequency)

          const machineOsc = ctx.createOscillator()
          machineOsc.type = 'square'
          machineOsc.frequency.value = 138
          const machineDepth = ctx.createGain()
          machineDepth.gain.value = 0.15
          machineOsc.connect(machineDepth)
          machineDepth.connect(fryGate.gain)

          fryOsc.start(now)
          fryDriftOsc.start(now)
          machineOsc.start(now)
          radioChain.extraNodes?.push(
            fryOsc,
            fryDepth,
            fryDriftOsc,
            fryDriftGain,
            machineOsc,
            machineDepth,
          )
          stopOscs.push(fryOsc, fryDriftOsc, machineOsc)
        }

        // Subtle filtered mechanical gear & dust crackle routed into layer.gain
        // so both song & mechanism fade and respond to proximity together.
        let crackleSrc: AudioBufferSourceNode | null = null
        if (this.crackleBuffer) {
          crackleSrc = ctx.createBufferSource()
          crackleSrc.buffer = this.crackleBuffer
          crackleSrc.loop = true
          const crackleFilter = ctx.createBiquadFilter()
          crackleFilter.type = 'bandpass'
          crackleFilter.frequency.value = 2150
          crackleFilter.Q.value = 1.4
          const crackleGain = ctx.createGain()
          crackleGain.gain.value = 0.024
          crackleSrc.connect(crackleFilter)
          crackleFilter.connect(crackleGain)
          crackleGain.connect(layer.gain)
          crackleSrc.start(now)
          radioChain.extraNodes?.push(crackleSrc, crackleFilter, crackleGain)
          stopOscs.push(crackleSrc)
        }

        // Periodic machine buffer micro-glitches every 5.0–8.0s.
        let chainStopped = false
        let stumbleTimer: ReturnType<typeof setTimeout> | null = null
        const scheduleStumble = () => {
          if (chainStopped) return
          const waitMs = (5.0 + Math.random() * 3.0) * 1000
          stumbleTimer = setTimeout(() => {
            if (chainStopped || !this.ctx || this.optionalLayers.get(key) !== layer) return
            if (this.ctx.state === 'running') {
              const t = this.ctx.currentTime
              const dipRate = 0.72 + Math.random() * 0.03
              const pr = src.playbackRate
              pr.cancelScheduledValues(t)
              pr.setValueAtTime(BASE_RATE, t)
              pr.linearRampToValueAtTime(dipRate, t + 0.08)
              pr.linearRampToValueAtTime(BASE_RATE, t + 0.22)
            }
            scheduleStumble()
          }, waitMs)
        }
        scheduleStumble()

        radioChain.stopModulation = () => {
          chainStopped = true
          if (stumbleTimer) {
            clearTimeout(stumbleTimer)
            stumbleTimer = null
          }
          for (const node of stopOscs) {
            try { node.stop() } catch { /* already stopped */ }
          }
        }
      }

      this.optionalLayers.set(key, layer)
      this.optionalStartCounts.set(key, (this.optionalStartCounts.get(key) ?? 0) + 1)
      const t = this.ctx.currentTime
      layer.gain.gain.setValueAtTime(0, t)
      layer.gain.gain.linearRampToValueAtTime(1, t + 1.2)
      return true
    })()
      .catch(() => false)
      .finally(() => {
        if (this.optionalInFlight.get(key) === pending) this.optionalInFlight.delete(key)
      })

    this.optionalInFlight.set(key, pending)
    void pending.then((played) => {
      if (
        !played
        && this.optionalEndListeners.get(key) === listenerSet
        && !this.optionalLayers.has(key)
      ) {
        this.optionalEndListeners.delete(key)
      }
    })
    return pending
  }

  /** Whether a keyed recording is playing, or on its way. */
  isPlaying(url: string, bus: 'music' | 'sfx' = 'music') {
    const key = `${bus}:${url}`
    return this.optionalLayers.has(key) || this.optionalInFlight.has(key)
  }

  /**
   * Fades out and releases one keyed personal recording, if it is playing.
   *
   * The layer is unregistered before the fade so its end callback — and any
   * restart logic listening on it — never fires for a deliberate stop.
   */
  stopOptional(url: string | null, bus: 'music' | 'sfx' = 'music', fade = 1.6) {
    if (!url || !this.ctx) return
    const key = `${bus}:${url}`
    this.optionalGen.set(key, (this.optionalGen.get(key) ?? 0) + 1)
    this.optionalInFlight.delete(key)
    this.optionalEndListeners.delete(key)
    const layer = this.optionalLayers.get(key)
    if (!layer) return
    this.optionalLayers.delete(key)
    const chain = this.radioChains.get(key)
    const t = this.ctx.currentTime
    layer.gain.gain.cancelScheduledValues(t)
    layer.gain.gain.setValueAtTime(layer.gain.gain.value, t)
    layer.gain.gain.linearRampToValueAtTime(0, t + fade)
    // The radio chain must outlive the fade, so its teardown waits for it.
    setTimeout(() => {
      layer.stop()
      if (!chain || this.radioChains.get(key) === chain) {
        this.teardownRadioChain(key)
      }
      this.radioProximity.delete(key)
    }, fade * 1000 + 150)
  }

  /**
   * Steers a radio-voiced keyed track: 0 = far (muffled, quiet), 1 = beside
   * or inside the source (full clarity). Safe to call every frame; values are
   * remembered so a chain created after a slow decode picks up where the
   * player already stands.
   */
  setOptionalProximity(url: string | null, bus: 'music' | 'sfx', proximity: number) {
    if (!url) return
    const key = `${bus}:${url}`
    const p = Math.min(1, Math.max(0, proximity))
    if (this.radioProximity.get(key) === p && this.radioChains.has(key)) return
    this.radioProximity.set(key, p)
    this.applyRadioProximity(key, p, 0.18)
  }

  private applyRadioProximity(key: string, proximity: number, ramp: number) {
    const chain = this.radioChains.get(key)
    if (!chain || !this.ctx) return
    // Far away only the bass carries across the lot; up close the top end and
    // the level open together, like walking up to a car with the radio on.
    // Broken music-box tracks open from 920 Hz outside to 4400 Hz inside so
    // vocal-fry grain and machine formants remain clear and articulate.
    const freq = chain.brokenMusicBox
      ? 920 * Math.pow(4400 / 920, proximity)
      : 420 * Math.pow(38, proximity)
    const level = chain.brokenMusicBox
      ? 0.32 + 0.68 * proximity * proximity
      : 0.22 + 0.78 * proximity * proximity
    const t = this.ctx.currentTime
    if (ramp <= 0) {
      chain.filter.frequency.setValueAtTime(freq, t)
      chain.gain.gain.setValueAtTime(level, t)
    } else {
      chain.filter.frequency.setTargetAtTime(freq, t, ramp)
      chain.gain.gain.setTargetAtTime(level, t, ramp)
    }
  }

  private teardownRadioChain(key: string) {
    const chain = this.radioChains.get(key)
    if (!chain) return
    this.radioChains.delete(key)
    // Stop stumble timer and modulation nodes immediately; wait 200 ms before
    // disconnecting so the 120 ms source release drains without clicking.
    chain.stopModulation?.()
    setTimeout(() => {
      try { chain.filter.disconnect() } catch { /* already disconnected */ }
      try { chain.gain.disconnect() } catch { /* already disconnected */ }
      try { chain.reverbSend.disconnect() } catch { /* already disconnected */ }
      chain.extraNodes?.forEach((node) => {
        try { node.disconnect() } catch { /* already disconnected */ }
      })
    }, 200)
  }

  /** Read-only diagnostics, surfaced only by the debug build below. */
  debugSnapshot(): AudioDebugSnapshot {
    const brokenMusicBoxKeys = [...this.radioChains.entries()]
      .filter(([, chain]) => chain.brokenMusicBox)
      .map(([key]) => key)
      .sort()
    const optionalPlaybackRates: Record<string, number> = {}
    for (const [key, layer] of this.optionalLayers.entries()) {
      if (layer.source) {
        optionalPlaybackRates[key] = Number(layer.source.playbackRate.value.toFixed(3))
      }
    }
    return {
      contextState: this.ctx?.state ?? 'uninitialized',
      currentAmbience: this.currentAmbience,
      currentMusic: this.currentMusic,
      activeOptionalKeys: [...this.optionalLayers.keys()].sort(),
      pendingOptionalKeys: [...this.optionalInFlight.keys()].sort(),
      optionalStartCounts: Object.fromEntries(this.optionalStartCounts),
      brokenMusicBoxKeys,
      optionalPlaybackRates,
    }
  }

  /** Silences everything — used on returning to the title. */
  stopAll(fade = 1.2) {
    this.playbackGeneration += 1
    const allKeys = new Set([
      ...this.optionalGen.keys(),
      ...this.optionalLayers.keys(),
      ...this.optionalInFlight.keys(),
    ])
    for (const key of allKeys) {
      this.optionalGen.set(key, (this.optionalGen.get(key) ?? 0) + 1)
    }
    this.optionalInFlight.clear()
    this.optionalEndListeners.clear()
    for (const stop of [...this.trafficStops]) stop()
    this.trafficStops.clear()
    for (const stop of [...this.oneShotStops]) stop()
    this.oneShotStops.clear()
    for (const layer of this.optionalLayers.values()) layer.stop()
    this.optionalLayers.clear()
    for (const key of [...this.radioChains.keys()]) this.teardownRadioChain(key)
    this.radioProximity.clear()
    this.ambience('none', fade)
    this.music('none', fade)
  }

  /**
   * A muffled music-box chord from an old radio, preceded by a brief burst of
   * tuning static. Three voicings, one per station. No-op if audio isn't running.
   */
  playRadioMemoryChord(stationIndex: number): void {
    const voicings: number[][] = [
      [62, 69, 74], // 88.7 — open fifths, a little lonely
      [64, 67, 71], // 93.1 — soft minor colour
      [60, 67, 72], // 101.9 — the last, widest, most hopeful
    ]
    const idx = ((Math.floor(stationIndex) % 3) + 3) % 3
    const notes = voicings[idx]
    this.oneShot((t, dest) => {
      const ctx = this.ctx!
      const lp = ctx.createBiquadFilter()
      lp.type = 'lowpass'
      lp.frequency.value = 1500
      lp.Q.value = 0.5
      lp.connect(dest)
      if (this.noiseBuffer) {
        const src = this.noiseSource()
        const bp = ctx.createBiquadFilter()
        bp.type = 'bandpass'
        bp.Q.value = 1.4
        bp.frequency.setValueAtTime(1800, t)
        bp.frequency.linearRampToValueAtTime(900 + idx * 450, t + 0.35)
        const ng = ctx.createGain()
        ng.gain.setValueAtTime(0.0001, t)
        ng.gain.linearRampToValueAtTime(0.03, t + 0.05)
        ng.gain.linearRampToValueAtTime(0.0001, t + 0.38)
        src.connect(bp)
        bp.connect(ng)
        ng.connect(dest)
        src.start(t)
        src.stop(t + 0.42)
      }
      notes.forEach((midi, i) => {
        const start = t + 0.34 + i * 0.16
        const o = ctx.createOscillator()
        o.type = 'triangle'
        o.frequency.value = note(midi)
        o.detune.value = (i - 1) * 6
        const g = ctx.createGain()
        g.gain.setValueAtTime(0.0001, start)
        g.gain.exponentialRampToValueAtTime(0.045 - i * 0.006, start + 0.012)
        g.gain.exponentialRampToValueAtTime(0.0001, start + 2.4)
        o.connect(g)
        g.connect(lp)
        o.start(start)
        o.stop(start + 2.5)
      })
    }, 1, 3600)
  }

  /**
   * Short synthesized physics one-shots for the Signal Decay sandbox. They run
   * through the sfx bus. No-op when audio is not running; intensity is clamped 0..1.
   */
  playPhysicsCue(
    kind: 'pulse' | 'shatter' | 'impact' | 'splash' | 'compile' | 'gravityDrop',
    intensity = 0.6,
  ): void {
    const k = Number.isFinite(intensity) ? Math.max(0, Math.min(1, intensity)) : 0.6
    if (!this.isRunning() || !this.ctx) return
    const noiseBuf = this.noiseBuffer
    const noiseBurst = (
      ctx: AudioContext,
      dest: AudioNode,
      t: number,
      dur: number,
      level: number,
      type: BiquadFilterType,
      from: number,
      to: number,
      q: number,
    ) => {
      if (!noiseBuf) return
      const src = this.noiseSource()
      const f = ctx.createBiquadFilter()
      f.type = type
      f.frequency.setValueAtTime(from, t)
      f.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur)
      f.Q.value = q
      const g = ctx.createGain()
      g.gain.setValueAtTime(0.0001, t)
      g.gain.linearRampToValueAtTime(Math.max(0.0002, level), t + Math.min(0.01, dur * 0.2))
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
      src.connect(f)
      f.connect(g)
      g.connect(dest)
      src.start(t)
      src.stop(t + dur + 0.05)
    }
    const tone = (
      ctx: AudioContext,
      dest: AudioNode,
      t: number,
      type: OscillatorType,
      from: number,
      to: number,
      dur: number,
      level: number,
      attack = 0.008,
    ) => {
      const o = ctx.createOscillator()
      o.type = type
      o.frequency.setValueAtTime(from, t)
      if (to !== from) o.frequency.exponentialRampToValueAtTime(Math.max(10, to), t + dur)
      const g = ctx.createGain()
      g.gain.setValueAtTime(0.0001, t)
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, level), t + attack)
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
      o.connect(g)
      g.connect(dest)
      o.start(t)
      o.stop(t + dur + 0.05)
    }

    this.oneShot((t, dest) => {
      const ctx = this.ctx!
      switch (kind) {
        case 'pulse':
          tone(ctx, dest, t, 'sine', 180, 720, 0.45, 0.11 + k * 0.08, 0.05)
          tone(ctx, dest, t, 'sine', 70, 38, 0.38, 0.16 + k * 0.1, 0.006)
          break
        case 'shatter': {
          noiseBurst(ctx, dest, t, 0.28 + k * 0.2, 0.09 + k * 0.07, 'bandpass', 5200, 1800, 0.9)
          const partials = [1760, 2349, 3136, 3951]
          partials.forEach((hz, i) => {
            tone(ctx, dest, t + i * 0.025, 'sine', hz * (0.97 + Math.random() * 0.06), hz * 0.98, 0.5 + k * 0.3, (0.035 + k * 0.02) / (1 + i * 0.35), 0.004)
          })
          break
        }
        case 'impact':
          tone(ctx, dest, t, 'sine', 120 - k * 30, 42, 0.22 + k * 0.18, 0.1 + k * 0.28, 0.004)
          noiseBurst(ctx, dest, t, 0.09, 0.02 + k * 0.05, 'lowpass', 900, 200, 0.7)
          break
        case 'splash': {
          noiseBurst(ctx, dest, t, 0.45 + k * 0.25, 0.05 + k * 0.07, 'bandpass', 1900, 700, 0.8)
          const drops = 3 + Math.floor(k * 4)
          for (let i = 0; i < drops; i++) {
            const s = t + 0.06 + i * (0.05 + Math.random() * 0.07)
            const hz = 900 + Math.random() * 1300
            tone(ctx, dest, s, 'sine', hz, hz * 1.35, 0.08, 0.03 + k * 0.025, 0.006)
          }
          break
        }
        case 'compile': {
          // Ascending golden three-note arpeggio: root, third, fifth.
          const arp = [72, 76, 79]
          arp.forEach((midi, i) => {
            const s = t + i * 0.12
            tone(ctx, dest, s, 'triangle', note(midi), note(midi), 1.3, 0.06 + k * 0.03, 0.01)
            tone(ctx, dest, s, 'sine', note(midi + 12), note(midi + 12), 1.8, 0.02 + k * 0.015, 0.01)
          })
          break
        }
        case 'gravityDrop':
          tone(ctx, dest, t, 'sine', 240, 34, 0.9 + k * 0.3, 0.12 + k * 0.1, 0.02)
          noiseBurst(ctx, dest, t, 0.7, 0.03 + k * 0.03, 'lowpass', 600, 80, 0.7)
          break
      }
    }, 1, 3200)
  }

  suspend() {
    if (this.ctx?.state === 'running') {
      this.ctx.suspend().catch(() => {})
    }
  }

  resume() {
    // Respect browser autoplay policy: never call resume() on visibility change
    // before the user has unlocked audio with an explicit gesture.
    if (this.everRunning && this.ctx?.state === 'suspended') {
      this.ctx.resume().catch(() => {})
    }
  }
}

export const audio = new AudioEngine()

// The window guard is not paranoia: a debug build's audio module is also
// imported by the unit tests, which run in node.
if (import.meta.env.VITE_ENABLE_DEBUG_TOOLS === 'true' && typeof window !== 'undefined') {
  const debugWindow = window as unknown as {
    __cpAudio?: { snapshot: () => AudioDebugSnapshot }
  }
  debugWindow.__cpAudio = {
    snapshot: () => audio.debugSnapshot(),
  }
}

export type { AmbienceId, MusicId }
