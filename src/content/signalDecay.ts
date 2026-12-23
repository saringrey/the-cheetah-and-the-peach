/**
 * SIGNAL DECAY — content for the memory-buffer level. 486 hours · holding the memory together.
 *
 * Played as Nick, inside a fracturing digital memory floating over a glowing
 * Bit-Sea. His Supertask hoodie print is flaking away. He recompiles three
 * corrupted sectors by hand, to rebuild one memory: Mari, and the white Corolla.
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
    { speaker: null, text: 'The Supertask logo on his chest flakes off in little cyan pixels. Eight million lines of code, and none of them know how to hold this.' },
    { speaker: 'Nick', text: 'Okay. Okay. I have fixed worse at four in the morning.' },
    { speaker: null, text: 'Three sectors are corrupted. If he can recompile them, she is still in here.' },
  ],
  'signalDecay.terminal': [
    { speaker: null, text: 'A terminal, flickering on the edge of the sea.' },
    { speaker: null, text: '> memory.restore --target "Mari" --source "every night I could not sleep"' },
    { speaker: null, text: '> WARNING: 3 sectors unreadable. Recommend: give up.' },
    { speaker: 'Nick', text: 'Recommendation noted. Declined. Same as the last hundred times.' },
  ],
  'signalDecay.sector1': [
    { speaker: null, text: 'The anomaly folds in on itself with a long, tired sigh.' },
    { speaker: null, text: 'Wreckage that was floating for hours comes down gently, like it just needed to be asked.' },
    { speaker: 'Nick', text: 'Gravity restored. One sector down. That is the easy kind of falling.' },
    { speaker: null, text: 'A little of the Dunkin smell comes back, which makes no sense, and he will take it.', shimmer: true },
  ],
  'signalDecay.sector2': [
    { speaker: null, text: 'The Signal Core settles onto the pad. The pad catches, latches, holds.' },
    { speaker: null, text: 'Relay bells ring down the line, one after another, each a little warmer than the last.' },
    { speaker: 'Nick', text: 'Compiled. No warnings. I am going to frame this one.' },
    { speaker: null, text: 'Somewhere under the static, a car door closes softly.', shimmer: true },
  ],
  'signalDecay.sector3': [
    { speaker: null, text: 'The archive lights from the floor up, shelf by shelf.' },
    { speaker: null, text: 'Every night he could not sleep is in here, filed and timestamped. None of it was wasted.' },
    { speaker: 'Nick', text: 'Core archive recompiled. The hope is that you would see this.', shimmer: true },
    { speaker: null, text: 'Far off, the portal wakes. It is the color of a peach.' },
  ],
  'signalDecay.portalLocked': [
    { speaker: null, text: 'The portal hums, but it will not open. Not all sectors are compiled yet.' },
    { speaker: 'Nick', text: 'Not yet. I am not leaving her half-rendered.' },
  ],
  'signalDecay.reunion': [
    { speaker: null, text: 'The last line compiles. The wireframe holds still, then fills with gold.' },
    { speaker: null, text: 'A white Corolla under a Westmont streetlight, the JEWEL lot empty and humming.' },
    { speaker: null, text: 'And her, leaning on the hood, laughing like she forgot to be tired.', shimmer: true },
    { speaker: 'Nick', text: 'Hi. It is me. I rebuilt you out of every good minute I had.' },
    { speaker: 'Nick', text: 'I typed this out at least one hundred times. I still do not have the right words.' },
    { speaker: 'Nick', text: 'Just how you are. That is all I ever wanted to say.', shimmer: true },
    { speaker: null, text: 'The silhouette tilts her head, exactly the way she does, and the sea goes quiet.' },
    { speaker: 'Nick', text: 'Cheetah. Kiss at lunch?', shimmer: true },
    { speaker: null, text: 'The portal opens, warm and ordinary, and he steps through toward the real thing.' },
  ],
}

export const SIGNAL_DECAY_WHISPERS: readonly string[] = [
  '> memory.integrity: 41%… 42%… still here.',
  'Hold on. I am compiling you as fast as I can.',
  '> retry (attempt 99 of 100)',
  'Every night I could not sleep, I kept the lights on for you.',
  '> ERR: cannot delete "my little light"',
  'The hope is that you would see this.',
]

export const PHYSICS_CONTROLS_COPY = {
  pulseLabel: 'Shockwave',
  spawnLabel: 'Spawn Voxels',
  gravityLabel: 'Low-G Drift',
  coherenceLabel: 'Signal Coherence',
} as const
