/**
 * THE FINAL MESSAGE — the closing words of the game.
 *
 * The message is shown in `groups`. Each group fades in on its own, holds, then the
 * next one follows. Empty strings inside a group render as a blank line.
 *
 * Keep groups short. The silence between them is doing as much work as the words.
 */

export interface MessageGroup {
  lines: string[]
  /** Seconds this group stays alone on screen before the next appears. */
  hold: number
}

export const FINAL_MESSAGE: MessageGroup[] = [
  { lines: ['Every road in this story was leading here.'], hold: 5.5 },
  {
    lines: [
      'Before the forest and the river,',
      'before the storm and the long climb,',
      'there was an ordinary evening',
      'and two people with nowhere else to be.',
    ],
    hold: 7.5,
  },
  { lines: ['A parking lot.', 'A white car.', 'And a conversation neither of them wanted to end.'], hold: 6.5 },
  { lines: ['Some journeys go a long way out', 'just to find the way back.'], hold: 6.5 },
  { lines: ['The Cheetah gave them a direction.', 'The Peach gave them a reason to slow down.'], hold: 6 },
]

/** Shown after the message, over the two of them beside the car. */
export const FINAL_LINE = 'The beginning was waiting for them all along.'

/**
 * Optional media. Drop the files in and set the paths — the game checks whether each
 * file exists and silently skips anything missing. Nothing breaks if they are all null.
 */
export const FINAL_MEDIA = {
  /** Small keepsake picture, shared with the forest memory. */
  photograph: '/memories/keepsake.png' as string | null,
  photographAlt: 'An illustrated keepsake card of a small cheetah sitting beside a peach.',
  /** The picture shown at the end of the PEARL scene. */
  togetherPhotograph: '/memories/together-ending.png' as string | null,
  togetherPhotographAlt:
    'An illustration of Rowan and Wren standing together at dusk beside a white sedan.',
  /** e.g. '/audio/voice/message.mp3' — plays once the message begins. */
  voiceRecording: null as string | null,
  /** e.g. '/audio/music/our-song.mp3' — replaces the generated ending music. */
  song: null as string | null,
}

/**
 * THE MOMENT SHE GETS IN.
 *
 * The first thing he says once she is beside him. Shown as dialogue, with his
 * display name from characters.ts above it.
 */
export const PEACHY_GREETING = [
  'Wren… that was a long way around. I keep thinking about how it started in a place this ordinary.',
  'The storm was hard. When trust gets broken, even a road you know stops looking familiar.',
  'But this is the one spot on the map I could always find. So I came here, and I hoped you would too.',
  'I do not need it to be perfect. I want to do the work: show up, listen, and say things while they are still small.',
  'And I would like to grow with you, exactly as you are, at whatever speed the two of us can manage.',
  'So. The heater works, the radio mostly works, and we have nowhere to be. Stay a while?',
]

/**
 * THE NOTE he hands her.
 *
 * Rendered as a folded piece of paper that opens on screen. Each string is its
 * own line, and an empty string is a blank line. FINAL_MESSAGE follows after it.
 */
export const THE_NOTE = {
  /** Small heading at the top of the paper. Set to null for none. */
  heading: null as string | null,
  lines: [
    'I wrote three drafts of this',
    'and folded the first two into boats.',
    '',
    'here is the plain version:',
    'I am glad you came back this way.',
  ],
  /** How long the note stays open before the message begins. Seconds. */
  hold: 11,
}

/**
 * Optional track played once, quietly, on arrival at the parking lot.
 * null uses the game's own generated score.
 */
export const APPROACH_SONG: string | null = null

/** How long the two of them sit in silence before the first line appears. Seconds. */
export const SILENCE_BEFORE_MESSAGE = 7
