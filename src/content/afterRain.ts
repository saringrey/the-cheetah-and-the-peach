/**
 * THE QUIET HOURS — Level 3.5 content. 4:12 a.m., after the storm.
 *
 * Played as Wren. A hushed pre-dawn sanctuary between the Storm Road and the
 * Fairmoor PEARL lot: three unsent drafts folded along the shore, three late
 * radio stations, a frosted window, and a pier where he is waiting.
 *
 * Keep it short and quiet. Nobody wins anything here; they just come back.
 *
 * NOTE: this file may only `import type` from './dialogue' — dialogue.ts spreads
 * AFTER_RAIN_DIALOGUE into DIALOGUE, so a value import would be circular.
 */

import type { DialogueLine } from './dialogue'

export type UnsentDraftId = 'draft-19' | 'draft-58' | 'draft-99'

export interface UnsentDraft {
  id: UnsentDraftId
  /** e.g. "First draft · 2:07 a.m." */
  numberLabel: string
  /** The hesitant line he struck out. */
  crossedOut: string
  /** The plain truth he never sent. */
  lines: string[]
  /** Her one-line reaction. */
  herThought: string
  /** Where the folded note lies on the shore (x, z). */
  shorePosition: [number, number]
  /** Open-water point the little paper boat drifts toward (x, z). */
  boatTarget: [number, number]
}

export interface RadioMemoryStation {
  id: string
  frequency: string
  title: string
  lines: DialogueLine[]
}

export const UNSENT_DRAFTS: readonly UnsentDraft[] = [
  {
    id: 'draft-19',
    numberLabel: 'First draft · 2:07 a.m.',
    crossedOut: 'Hope your night is going well, no need to reply.',
    lines: ['I am sorry about how I said it.', 'I was worried, and it came out loud.', 'None of it was about you.'],
    herThought: 'So he was worried too.',
    shorePosition: [11.5, 31.0],
    boatTarget: [6, 24],
  },
  {
    id: 'draft-58',
    numberLabel: 'Second draft · 3:14 a.m.',
    crossedOut: 'Perhaps we should talk about this some other week.',
    lines: ['I do not want to wait a week.', 'I would rather get it wrong tonight', 'than get it right too late.'],
    herThought: 'That one sounds more like him.',
    shorePosition: [13.5, -20.5],
    boatTarget: [8, -14],
  },
  {
    id: 'draft-99',
    numberLabel: 'Last draft · 4:02 a.m.',
    crossedOut: 'I understand if you have already gone home.',
    lines: ['I will be at the pier when the sky turns.', 'You do not have to say anything.', 'I am only a few steps behind, Wren.'],
    herThought: 'A few steps. I can manage a few steps.',
    shorePosition: [-16.5, -13.0],
    boatTarget: [-8, -2],
  },
]

export const RADIO_MEMORIES: readonly RadioMemoryStation[] = [
  {
    id: 'fairmoor-late',
    frequency: '88.7 FM',
    title: 'Fairmoor, late',
    lines: [
      { speaker: null, text: 'Static, then a slow song. The same one from the Pearl lot.' },
      { speaker: 'Rowan', text: 'The dome light on, two coffees going cold on the dash.' },
      { speaker: null, text: 'She had been explaining the plot of a film neither of them finished.' },
    ],
  },
  {
    id: 'harbor-dusk',
    frequency: '93.1 FM',
    title: 'Harbor Park, dusk',
    lines: [
      { speaker: null, text: 'A soft guitar through the hiss. Harbor Park, the sky going peach.' },
      { speaker: 'Wren', text: 'Biscuit and Comet are going to be so jealous we got the good bench.' },
      { speaker: 'Rowan', text: 'Lunch by the pond tomorrow?' },
    ],
  },
  {
    id: 'every-night',
    frequency: '101.9 FM',
    title: 'The late show',
    lines: [
      { speaker: null, text: 'Only a hum. Then, under it, a voice she knows.' },
      { speaker: 'Rowan', text: 'This one goes out to anybody taking the long way home.' },
      { speaker: null, text: 'He always did want to be a radio host.' },
    ],
  },
]

export const FROST_GLASS_CONFIG: {
  promptHint: string
  revealedSketchTitle: string
  revealedWhisper: string
  afterDialogue: DialogueLine[]
} = {
  promptHint: 'Breathe on the glass',
  revealedSketchTitle: 'We were here',
  revealedWhisper: 'lunch by the pond? · follow the porch light',
  afterDialogue: [
    { speaker: null, text: 'Her breath clears a small circle in the frost.' },
    { speaker: null, text: 'A heart drawn with one finger, and three words: “we were here.”', shimmer: true },
    { speaker: null, text: 'Under it, in his hand: “lunch by the pond? · follow the porch light.”', shimmer: true },
    { speaker: null, text: 'It was here the whole time, under the cold.' },
  ],
}

export const AFTER_RAIN_DIALOGUE: Record<string, DialogueLine[]> = {
  'afterRain.start': [
    { speaker: null, text: '4:12 a.m. The rain has finally let go.' },
    { speaker: null, text: 'Everything is wet and silver, and so quiet she can hear the eaves.' },
    { speaker: null, text: 'Something folded is glimmering along the water’s edge.' },
  ],
  'afterRain.coffeeCups': [
    { speaker: null, text: 'Two paper coffee cups on the rail, one on each side. Both long cold.' },
    { speaker: null, text: 'One has a lid drawn on in pen. That was a whole argument once.' },
  ],
  'afterRain.swings': [
    { speaker: null, text: 'Two swings, just like the ones at Alder, turning in no wind at all.' },
    { speaker: null, text: 'She sits. The chains are cold. It is a good spot anyway.' },
  ],
  'afterRain.conservatoryToast': [
    { speaker: null, text: 'Cinnamon-sugar crumbs on a saucer, and a dog-eared hardcover beside them.' },
    { speaker: null, text: 'The corner is folded two pages before the ending.' },
    { speaker: null, text: 'Somebody has kept this warm. Somebody was hoping.', shimmer: true },
  ],
  'afterRain.pierNotYet': [
    { speaker: null, text: 'The pier is right there. Her feet will not take her yet.' },
    { speaker: null, text: 'His unsent notes are still lying ashore. She wants to read them first.' },
  ],
  'afterRain.reunion': [
    { speaker: null, text: 'He is at the very end of the pier, with his back to the dawn.' },
    { speaker: 'Rowan', text: 'Wren. You came.' },
    { speaker: 'Wren', text: 'I read the notes. The crossed-out parts too.' },
    { speaker: 'Rowan', text: 'The crossed-out parts were not finished.' },
    { speaker: 'Wren', text: 'They were the best bits.' },
    { speaker: 'Rowan', text: 'I am sorry about the storm.' },
    { speaker: 'Wren', text: 'So am I. We both got very loud for two people who agree.' },
    { speaker: 'Rowan', text: 'I walked to Fernley and back. I kept looking over my shoulder for you.' },
    { speaker: 'Wren', text: 'I was only a few steps behind, Rowan.', shimmer: true },
    { speaker: null, text: 'The sky goes the color of a peach. Neither of them says anything for a while.' },
    { speaker: 'Rowan', text: 'Come with me? There is somewhere I want to show you again.', shimmer: true },
  ],
}

export const AFTER_RAIN_WHISPERS: readonly string[] = [
  'It stopped raining a while ago. You can come out now.',
  'Nothing has to be fixed before sunrise.',
  'Breathe. The water is only water.',
  'Someone left a lantern lit for you.',
  'Tomorrow might be a softer day.',
  'Whatever was loud has gone quiet.',
]
