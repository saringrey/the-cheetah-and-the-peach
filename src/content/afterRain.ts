/**
 * THE QUIET HOURS — Level 3.5 content. 4:12 a.m., after the storm.
 *
 * Played as Mari. A hushed pre-dawn sanctuary between the Storm Road and the
 * Westmont JEWEL lot: three unsent drafts folded along the shore, three late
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
  /** e.g. "Draft nineteen · 2:07 a.m." */
  numberLabel: string
  /** The hesitant, too-clever line he struck out. */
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
    numberLabel: 'Draft nineteen · 2:07 a.m.',
    crossedOut: 'Hey, hope your night is going okay, no pressure at all.',
    lines: [
      'I am sorry for how I said it.',
      'I was scared, and I got loud.',
      'You were never the thing I was angry at.',
    ],
    herThought: 'He was scared too. I think I always knew that.',
    shorePosition: [11.5, 31.0],
    boatTarget: [6, 24],
  },
  {
    id: 'draft-58',
    numberLabel: 'Draft fifty-eight · 3:14 a.m.',
    crossedOut: 'Maybe we both just need some space to figure things out.',
    lines: [
      'I do not need space from you.',
      'I need you, just how you are.',
      'Every song tonight sounds like you.',
    ],
    herThought: 'Every song reminded him of me. Every one reminded me of him.',
    shorePosition: [13.5, -20.5],
    boatTarget: [8, -14],
  },
  {
    id: 'draft-99',
    numberLabel: 'Draft ninety-nine · 4:02 a.m.',
    crossedOut: 'I understand if you never want to hear from me again.',
    lines: [
      'I will be at the pier when the sky turns.',
      'You do not have to say anything.',
      'I am right behind you, Mari. I always was.',
    ],
    herThought: 'Right behind me. Even in the dark.',
    shorePosition: [-16.5, -13.0],
    boatTarget: [-8, -2],
  },
]

export const RADIO_MEMORIES: readonly RadioMemoryStation[] = [
  {
    id: 'westmont-late',
    frequency: '88.7 FM',
    title: 'Westmont, late',
    lines: [
      { speaker: null, text: 'Static, then a slow song. The same one from the JEWEL lot.' },
      { speaker: 'Nick', text: 'Your white Corolla, the dome light on. Two Dunkin cups going cold.' },
      { speaker: null, text: 'She had laughed so hard she forgot to be tired.' },
    ],
  },
  {
    id: 'liberty-dusk',
    frequency: '93.1 FM',
    title: 'Liberty Park, dusk',
    lines: [
      { speaker: null, text: 'A soft guitar through the hiss. Liberty Park, the sky going peach.' },
      { speaker: 'Maggi', text: 'Durk and Apollo are going to be so jealous we got the good bench.' },
      { speaker: 'Nick', text: 'Kiss at lunch tomorrow?' },
    ],
  },
  {
    id: 'every-night',
    frequency: '101.9 FM',
    title: 'Every night I could not sleep',
    lines: [
      { speaker: null, text: 'Only a hum. Then, under it, a voice she knows better than her own.' },
      { speaker: 'Nick', text: 'Every night I could not sleep, I played you the long way home.' },
      { speaker: null, text: 'Every song that reminded him of her. All of them, still on.' },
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
  revealedSketchTitle: 'Forever, I love',
  revealedWhisper: 'kiss at lunch? · my little light',
  afterDialogue: [
    { speaker: null, text: 'Her breath clears a small circle in the frost.' },
    {
      speaker: null,
      text: 'A child’s ballpoint heart, glowing: “forever, i love.”',
      shimmer: true,
    },
    { speaker: null, text: 'And under it, in his hand: “kiss at lunch? · my little light.”', shimmer: true },
    { speaker: null, text: 'It was here the whole time, under the cold.' },
  ],
}

export const AFTER_RAIN_DIALOGUE: Record<string, DialogueLine[]> = {
  'afterRain.start': [
    { speaker: null, text: '4:12 a.m. The rain has finally let go.' },
    { speaker: null, text: 'Everything is wet and silver, and so quiet she can hear the eaves.' },
    { speaker: null, text: 'Something folded is glimmering along the water’s edge.' },
  ],
  'afterRain.dunkinCups': [
    { speaker: null, text: 'Two Dunkin cups on the rail, one on each side. Both long cold.' },
    { speaker: null, text: 'He always bought two. He never once asked why she took the straw.' },
  ],
  'afterRain.swings': [
    { speaker: null, text: 'Two swings at Ty Warner, still dripping, turning in no wind at all.' },
    { speaker: null, text: 'She sits. The chains are cold. It still feels like theirs.' },
  ],
  'afterRain.conservatoryToast': [
    { speaker: null, text: 'Cinnamon-sugar crumbs on a saucer, and a dog-eared hardcover beside them.' },
    { speaker: null, text: 'The corner is folded where he stopped reading to look at her instead.' },
    { speaker: null, text: 'Somebody has kept this warm. Somebody was hoping.', shimmer: true },
  ],
  'afterRain.pierNotYet': [
    { speaker: null, text: 'The pier is right there. Her feet will not take her yet.' },
    { speaker: null, text: 'His unsent notes are still lying ashore. She wants to read them first.' },
  ],
  'afterRain.reunion': [
    { speaker: null, text: 'He is at the very end of the pier, with his back to the dawn.' },
    { speaker: 'Nick', text: 'Maggi. You came.' },
    { speaker: 'Maggi', text: 'I read the notes. All of them. The crossed-out parts too.' },
    { speaker: 'Nick', text: 'I typed that at least one hundred times. None of them were ever right.' },
    { speaker: 'Maggi', text: 'They were right enough.' },
    { speaker: 'Nick', text: 'I am sorry about the storm. All of it. I was not angry at you.' },
    { speaker: 'Maggi', text: 'I know. I was scared too. We were both so loud.' },
    { speaker: 'Nick', text: 'I walked until my legs went numb. I kept hoping you were behind me.' },
    { speaker: 'Maggi', text: 'Nick. I am always right behind you.', shimmer: true },
    { speaker: 'Nick', text: 'My little light.', shimmer: true },
    { speaker: null, text: 'The sky goes the color of a peach. Neither of them says anything for a while.' },
    { speaker: 'Nick', text: 'Come with me? There is somewhere I want to be with you.', shimmer: true },
  ],
}

export const AFTER_RAIN_WHISPERS: readonly string[] = [
  'It stopped raining a while ago. You can come out now.',
  'Nothing has to be fixed before sunrise.',
  'Breathe. The water is only water.',
  'He is still awake, somewhere, thinking of you.',
  'Maybe tomorrow will be kinder to you.',
  'Whatever was loud has gone quiet.',
]
