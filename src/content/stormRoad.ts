/**
 * THE STORM ROAD — Level 3 content, dialogue, cut-off whispers, and closing card.
 *
 * Played as Rowan (Peach), walking alone through a night storm between two
 * small towns after an argument with Wren (Cheetah). Seven landmarks along the
 * road each give one memory back.
 */

import type { DialogueLine } from './dialogue'
import type { MessageGroup } from './finalMessage'

export const STORM_ROAD_DIALOGUE = {
  'storm.start': [
    { speaker: null, text: 'Halfway between Elmsworth and Fernley, and every streetlight is out.' },
    { speaker: 'Rowan', text: 'I said I was only a few steps behind. Then I let the road split.', shimmer: true },
  ],
  'storm.elmsworthSign': [
    { speaker: null, text: 'Harbor Park, at Mill and Harbor. The rain is filling every gutter.' },
    { speaker: 'Rowan', text: 'From the Pearl lot in Fairmoor, around Alder, and all the way out here.', shimmer: true },
  ],
  'storm.culdesac': [
    { speaker: null, text: 'One porch bulb flickers over wet siding and a crooked mailbox.' },
    { speaker: 'Rowan', text: 'We used to walk past here on warm nights, guessing who lived inside.', shimmer: true },
  ],
  'storm.footprints': [
    { speaker: null, text: 'Cold blue bus-shelter light. A cracked phone lies face-up in a puddle.' },
    { speaker: 'Rowan', text: 'No signal. I wrote the message anyway, and it never left.' },
  ],
  'storm.lunchBench': [
    { speaker: null, text: 'A wet scrap of paper by the bench: "lunch by the pond?" The ink is running.', shimmer: true },
    { speaker: 'Rowan', text: 'We split one sandwich and stayed until the ducks gave up on us.' },
  ],
  'storm.alley': [
    { speaker: null, text: 'A dead flashlight and a folded map on a crate, beside a dark sedan.' },
    { speaker: 'Rowan', text: 'The batteries quit an hour ago. I kept walking as if I could see.' },
  ],
  'storm.bridge': [
    { speaker: null, text: 'Black creek water under broken planks. The lamps on Alder Hill fade into fog.' },
    { speaker: 'Rowan', text: 'I thought I saw the Cheetah on the far bank. Then the lightning passed.', shimmer: true },
  ],
  'storm.blockedTurnoff': [
    { speaker: 'Rowan', text: 'I stood here asking for a sign. All I got was more weather.' },
    { speaker: 'Rowan', text: 'So here is mine. I liked you exactly as you are, Wren.', shimmer: true },
  ],
  'storm.taillights': [
    { speaker: null, text: 'Two red taillights slide away down the Fernley road.' },
    { speaker: 'Rowan', text: 'I called out, but the rain was louder.' },
  ],
  'storm.overlook': [
    { speaker: null, text: 'A cold stone rail at the edge. Harbor Park lies dark below the rain.' },
    { speaker: 'Rowan', text: 'One Peach, one Cheetah, one long way around. I am turning back.', shimmer: true },
  ],
} satisfies Record<string, DialogueLine[]>

/** Golden 1-second memory-glitch whisper fragments from Wren & Rowan's warm memories. */
export const STORM_FLASHBACK_WHISPERS: string[] = [
  'follow the porch light',
  'stay a little longer...',
  'lunch by the pond?',
  'only a few steps behind',
  'tell me how it works again',
  'you make this place feel like magic.',
  'exactly as you are.',
]

/** Short cut-off echoes heard through the rain on Rowan's Elmsworth/Fernley walk. */
export const STORM_WHISPERS: string[] = [
  '…that is not what I meant…',
  '…is anyone out there…',
  '…how did we get so far apart…',
  '…keep walking… just keep walking…',
  '…Fairmoor… the Pearl parking lot…',
  '…walking around Harbor Park…',
  '…lunch by the pond…',
  '…Wren… exactly as you are…',
]

/** Closing stanzas for Rowan's Dark Overlook ending card. */
export const STORM_ENDING_GROUPS: MessageGroup[] = [
  { lines: ['A parking lot in Fairmoor.', 'Alder. Walking around Harbor Park.'], hold: 4.4 },
  { lines: ['"Lunch by the pond?" on a scrap of paper.', 'Cheetah and Peach, before the weather turned.'], hold: 4.2 },
  { lines: ['Elmsworth to Fernley in the dark.', 'Every landmark had kept something for us.', 'I only had to walk far enough to find it.'], hold: 4.8 },
  { lines: ['No sign ever came.', 'I know the way back now, and I like you exactly as you are.', 'Wren, I am only a few steps behind you.'], hold: 5.0 },
]

export const STORM_ENDING_FINAL_LINE = 'The Peach turns around. The Cheetah left a light on.'
