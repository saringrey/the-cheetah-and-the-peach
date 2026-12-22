/**
 * SIGNAL DECAY — content for the memory-buffer level. 486 hours · holding the memory together.
 *
 * Played as Rowan, inside a fracturing digital memory floating over a glowing
 * Bit-Sea. His Nightloop hoodie print is flaking away. He recompiles three
 * corrupted sectors by hand, to rebuild one memory: Wren, and the white sedan.
 *
 * Tone: tender, tired, stubborn, a little funny. Engineer words for love.
 *
 * NOTE: this file may only `import type` from './dialogue' — dialogue.ts spreads
 * SIGNAL_DECAY_DIALOGUE into DIALOGUE, so a value import would be circular.
 */

import type { DialogueLine } from './dialogue'

export type SignalSectorId = 'vortex' | 'compilePad' | 'coreArchive'

export interface SignalSectorSpec {
  id: SignalSectorId
  title: string
  /** World-space (x, z) centre of the sector. */
  center: [number, number]
  hint: string
}

export const SIGNAL_SECTORS: readonly SignalSectorSpec[] = [
  {
    id: 'vortex',
    title: 'Sector 01 · Gravity Anomaly',
    center: [-22, 16],
    hint: 'The courtyard has lost its gravity. Pulse it back together and bring the wreckage down.',
  },
  {
    id: 'compilePad',
    title: 'Sector 02 · Compile Pad',
    center: [22, 10],
    hint: 'The pad is waiting for weight. Set the Signal Core on it and ring the relay bells.',
  },
  {
    id: 'coreArchive',
    title: 'Sector 03 · Core Archive',
    center: [0, -34],
    hint: 'The archive is still dark. Walk in and let it remember.',
  },
]

export const SIGNAL_DECAY_DIALOGUE: Record<string, DialogueLine[]> = {
  'signalDecay.start': [
    { speaker: null, text: 'Hour 486. The memory is coming apart at the edges, and so is his hoodie.' },
    { speaker: null, text: 'The Nightloop logo on his back flakes off in little cyan pixels. None of the code he knows was written to hold this.' },
    { speaker: 'Rowan', text: 'Okay. Okay. I have fixed worse at four in the morning.' },
    { speaker: null, text: 'Three sectors are corrupted. If he can recompile them, the evening is still in here.' },
  ],
  'signalDecay.terminal': [
    { speaker: null, text: 'A terminal, flickering on the edge of the sea.' },
    { speaker: null, text: '> memory.restore --target "Wren" --source "one ordinary evening"' },
    { speaker: null, text: '> WARNING: 3 sectors unreadable. Recommend: give up.' },
    { speaker: 'Rowan', text: 'Recommendation noted. Declined.' },
  ],
  'signalDecay.sector1': [
    { speaker: null, text: 'The anomaly folds in on itself with a long, tired sigh.' },
    { speaker: null, text: 'Wreckage that was floating for hours comes down gently, like it just needed to be asked.' },
    { speaker: 'Rowan', text: 'Gravity restored. One sector down. That is the easy kind of falling.' },
    { speaker: null, text: 'The air smells of coffee, which makes no sense, and he will take it.', shimmer: true },
  ],
  'signalDecay.sector2': [
    { speaker: null, text: 'The Signal Core settles onto the pad. The pad catches, latches, holds.' },
    { speaker: null, text: 'Relay bells ring down the line, one after another, each a little warmer than the last.' },
    { speaker: 'Rowan', text: 'Compiled. No warnings. I am going to frame this one.' },
    { speaker: null, text: 'Somewhere under the static, a car door closes softly.', shimmer: true },
  ],
  'signalDecay.sector3': [
    { speaker: null, text: 'The archive lights from the floor up, shelf by shelf.' },
    { speaker: null, text: 'Every small thing is in here, filed and timestamped. None of it was wasted.' },
    { speaker: 'Rowan', text: 'Core archive recompiled. Checksum matches. It really did happen.', shimmer: true },
    { speaker: null, text: 'Far off, the portal wakes. It is the color of a peach.' },
  ],
  'signalDecay.portalLocked': [
    { speaker: null, text: 'The portal hums, but it will not open. Not all sectors are compiled yet.' },
    { speaker: 'Rowan', text: 'Not yet. I am not leaving this half-rendered.' },
  ],
  'signalDecay.reunion': [
    { speaker: null, text: 'The last line compiles. The wireframe holds still, then fills with gold.' },
    { speaker: null, text: 'A white sedan under a Fairmoor streetlight, the Pearl lot empty and humming.' },
    { speaker: null, text: 'And her, leaning on the hood, halfway through a joke.', shimmer: true },
    { speaker: 'Rowan', text: 'Hi. I rebuilt you out of every good minute I had.' },
    { speaker: 'Rowan', text: 'You are exactly as you are. I did not change a line.', shimmer: true },
    { speaker: null, text: 'The silhouette tilts her head, and the sea goes quiet.' },
    { speaker: 'Rowan', text: 'Cheetah. Lunch by the pond?', shimmer: true },
    { speaker: null, text: 'The portal opens, warm and ordinary, and he steps through toward the real thing.' },
  ],
}

export const SIGNAL_DECAY_WHISPERS: readonly string[] = [
  '> memory.integrity: 41%… 42%… still here.',
  'Hold on. I am compiling as fast as I can.',
  '> retry (attempt 99 of 100)',
  'I left the lights on.',
  '> ERR: cannot delete "porch light"',
  '> note to self: it was worth the disk space',
]

export const PHYSICS_CONTROLS_COPY = {
  pulseLabel: 'Shockwave',
  spawnLabel: 'Spawn Voxels',
  gravityLabel: 'Low-G Drift',
  coherenceLabel: 'Signal Coherence',
} as const
