/**
 * THE STORM ROAD — Level 3 content, dialogue, cut-off whispers, and closing card.
 *
 * Played as Nick (Peach) stumbling alone in the pitch-dark rain between Lombard
 * and Glen Ellyn at his absolute rock bottom after a brutal fight with Mari
 * (Cheetah). Raw, jarring, upsetting, and completely honest.
 */

import type { DialogueLine } from './dialogue'
import type { MessageGroup } from './finalMessage'

export const STORM_ROAD_DIALOGUE = {
  'storm.start': [
    {
      speaker: null,
      text: 'Pitch dark between Lombard and Glen Ellyn. My throat hurts from crying.',
    },
    {
      speaker: 'Nick',
      text: "I told Mari I'm always right behind you. Now I can't breathe.",
      shimmer: true,
    },
  ],
  'storm.lombardSign': [
    {
      speaker: null,
      text: 'Liberty Park. Parkway & Liberty. Rain drowning every street.',
    },
    {
      speaker: 'Nick',
      text: 'Westmont JEWEL lot. Walking around Ty Warner till my legs went numb.',
      shimmer: true,
    },
  ],
  'storm.culdesac': [
    {
      speaker: null,
      text: 'One dead porch bulb shaking over rain-wet siding and a crooked mailbox.',
    },
    {
      speaker: 'Nick',
      text: 'We walked past here laughing on warm nights. Now nothing answers back.',
      shimmer: true,
    },
  ],
  'storm.footprints': [
    {
      speaker: null,
      text: 'Cold blue bus-shelter light. A cracked phone face-up in the puddle.',
    },
    {
      speaker: 'Nick',
      text: "I wasn't messaging other people. My hands were shaking begging for help.",
    },
  ],
  'storm.lunchBench': [
    {
      speaker: null,
      text: 'Wet scrap beside the bench: "kiss at lunch?" Still smeared in ink.',
      shimmer: true,
    },
    {
      speaker: 'Nick',
      text: 'Back then one quiet second at lunch felt like the whole world.',
    },
  ],
  'storm.alley': [
    {
      speaker: null,
      text: 'Crumpled foil in the alley mud beside a cold, dark sedan.',
    },
    {
      speaker: 'Nick',
      text: 'Just trying to numb the pain for five minutes. Nothing stopped hurting.',
    },
  ],
  'storm.bridge': [
    {
      speaker: null,
      text: "Black creek water under broken planks. Ty Warner's summit glow dying in fog.",
    },
    {
      speaker: 'Nick',
      text: 'Thought I saw my Cheetah across the creek. Lightning killed it cold.',
      shimmer: true,
    },
  ],
  'storm.blockedTurnoff': [
    {
      speaker: 'Nick',
      text: "Fell in the mud right here. Divine intervention didn't even reassure me.",
    },
    {
      speaker: 'Nick',
      text: 'I loved you just how you are, Mari. Imperfections and all.',
      shimmer: true,
    },
  ],
  'storm.taillights': [
    {
      speaker: null,
      text: 'Two red taillights bleeding across wet weeds down the Glen Ellyn road.',
    },
    {
      speaker: 'Nick',
      text: 'Tried to yell her name. They only drifted farther into the dark.',
    },
  ],
  'storm.overlook': [
    {
      speaker: null,
      text: 'Cold stone rail at the edge. Liberty Park black below the rain.',
    },
    {
      speaker: 'Nick',
      text: 'Still your Peach. Still my Cheetah. Even here at rock bottom.',
      shimmer: true,
    },
  ],
} satisfies Record<string, DialogueLine[]>

/** Golden 1-second memory-glitch whisper fragments from Mari & Nick's warm memories. */
export const STORM_FLASHBACK_WHISPERS: string[] = [
  'my little light',
  'oh my, angel angel angel...',
  'kiss at lunch?',
  'always right behind you',
  'your brain is so fascinating',
  'you are so fucking magical.',
  'just how you are.',
]

/** Short cut-off jarring echoes heard through the rain on Nick's Lombard/Glen Ellyn walk. */
export const STORM_WHISPERS: string[] = [
  '…you think I’m messaging someone else…',
  '…please, God, just give me a sign…',
  '…how do I help her when I’m breaking too…',
  '…just numb it… make it stop…',
  '…Westmont… the JEWEL parking lot…',
  '…walking around Liberty Park…',
  '…kiss at lunch…',
  '…Mari… just how you are…',
]

/** Closing stanzas for Nick's Dark Overlook ending card. */
export const STORM_ENDING_GROUPS: MessageGroup[] = [
  {
    lines: [
      'Westmont JEWEL parking lot.',
      'Ty Warner. Walking around Liberty Park.',
    ],
    hold: 4.4,
  },
  {
    lines: [
      '"Kiss at lunch?" bashful and sweet.',
      'Cheetah and Peach before the floor gave out.',
    ],
    hold: 4.2,
  },
  {
    lines: [
      'Lombard and Glen Ellyn in the dark.',
      'Crying for help — not messaging other people.',
      'Doing anything just to go numb.',
    ],
    hold: 4.8,
  },
  {
    lines: [
      'Divine intervention never answered back.',
      'I loved you just how you are — imperfections and all.',
      'Mari, I am always right behind you.',
    ],
    hold: 5.0,
  },
]

export const STORM_ENDING_FINAL_LINE =
  'Still your Peach. Always my Cheetah.'
