/**
 * GAME CONTENT — title, chapter names, and the short lines of prose that punctuate
 * the journey. All editable.
 */

export const TITLE = {
  main: 'The Cheetah & The Peach',
  subtitle: 'A Little Journey Back to the Beginning',
}

export type ChapterId =
  | 'title'
  | 'cabin'
  | 'cottage'
  | 'town'
  | 'stormRoad'
  | 'afterRain'
  | 'signalDecay'
  | 'forest'
  | 'crossing'
  | 'mountain'
  | 'transition'
  | 'parkingLot'
  | 'ending'

/** The card that briefly appears when a chapter begins. */
export const CHAPTER_TITLES: Record<ChapterId, { title: string; subtitle?: string }> = {
  title: { title: 'The Cheetah & The Peach' },
  cabin: { title: 'The Cabin', subtitle: 'quiet shelter from the storm' },
  cottage: { title: 'The Morning', subtitle: 'autumn outside the cabin' },
  town: { title: 'Alder Park', subtitle: 'every path, and the big hill above it' },
  stormRoad: { title: 'HARBOR PARK.', subtitle: 'TOTAL DARKNESS.' },
  afterRain: { title: 'The Quiet Hours', subtitle: '4:12 a.m., after the storm' },
  signalDecay: { title: 'Signal Decay', subtitle: '486 hours · holding the memory together' },
  forest: { title: 'The Memory Forest', subtitle: 'what we kept' },
  crossing: { title: 'The Quiet Water', subtitle: 'a place to breathe' },
  mountain: { title: 'The Long Climb', subtitle: 'toward the stars' },
  transition: { title: 'The Way Down', subtitle: '' },
  parkingLot: { title: '', subtitle: '' },
  ending: { title: '', subtitle: '' },
}

/** The single line that opens the game, over black, before she wakes. */
export const OPENING_LINE = 'When the weather turns, quiet places still remember the way home.'

/** The first level: home out of the storm, and cinnamon toast. */
export const CABIN_LINES = {
  home: 'Out of the storm, at least for tonight. Let the noise stay outside.',
  hungry: 'Everything else can wait a minute. Make something warm — cinnamon toast.',
  toasting: 'The small rituals still hold.',
  ready: 'Warm and golden. Enough for tonight.',
  carry: 'Over by the fire, before the quiet slips away.',
  first: 'Butter, sugar, cinnamon. One simple thing that still tastes steady.',
  last: 'Warm hands by the fire. A steadier breath, just for tonight…',
}

/** Held on the black card between every chapter. */
export const INTERSTITIAL_LINE = 'Exactly as you are'

/** Stark fade-to-black card shown when entering or leaving Rowan's Harbor Park level. */
export const HARBOR_PARK_INTERSTITIAL = 'HARBOR PARK. TOTAL DARKNESS.'

export interface SweetLoadingMessage {
  from: string
  text: string
}

export const SWEET_LOADING_MESSAGES: SweetLoadingMessage[] = [
  { from: 'Wren', text: 'the kettle is on. take your boots off first.' },
  { from: 'Rowan', text: 'follow the porch light' },
  { from: 'Wren', text: 'tell me how it works again' },
  { from: 'Wren', text: 'you make this place feel like magic.' },
  { from: 'Wren', text: 'lunch by the pond?' },
  { from: 'Rowan', text: 'exactly as you are. muddy boots and all.' },
  { from: 'Rowan', text: 'only a few steps behind, cheetah.' },
  { from: 'Rowan', text: 'i saved you the window seat.' },
  { from: 'Wren', text: 'we walked around Harbor Park until the streetlights came on' },
  { from: 'Rowan', text: 'still thinking about that first night in the Pearl parking lot' },
  { from: 'Wren', text: 'the quiet places are the best ones' },
  { from: 'Rowan', text: 'there is a good bench at the top of Alder Hill' },
  { from: 'Wren', text: 'you still look back to check i am keeping up' },
  { from: 'Rowan', text: 'two mugs cooling on the dash, rain on the windshield' },
]

let sweetMessageIndex = 0

export function nextSweetLoadingMessage(): SweetLoadingMessage {
  const message = SWEET_LOADING_MESSAGES[sweetMessageIndex % SWEET_LOADING_MESSAGES.length]
  sweetMessageIndex = (sweetMessageIndex + 1) % SWEET_LOADING_MESSAGES.length
  return message
}

/** Shown once, softly, the first time she steps outside the cottage. */
export const FIRST_STEP_LINE = 'Follow the lights.'

/** Prompts. Verbs only — the interaction system supplies the object. */
export const PROMPTS = {
  inspect: 'Look',
  talk: 'Speak',
  collect: 'Take',
  deliver: 'Give',
  water: 'Water',
  sit: 'Sit',
  pet: 'Pet',
  ring: 'Ring',
  open: 'Open',
  reveal: 'Reach out',
  enter: 'Get in',
  make: 'Make',
  slice: 'Slice',
  toast: 'Toast',
  butter: 'Hold to spread',
  sprinkle: 'Hold to shake',
  eat: 'Take a bite',
}

/** Hints that appear only if the player has been still and lost for a while. */
export const GENTLE_NUDGES = {
  cabin: 'The bread is on the kitchen counter.',
  cottage: 'The cabin door is open to the autumn woods.',
  town: 'Explore Alder Park, or climb the big hill.',
  stormRoad: 'Keep walking down the wet road through the fog.',
  afterRain: 'Three folded notes are glimmering along the water’s edge.',
  signalDecay: 'Three sectors of the memory are still corrupted: the vortex, the pad, the archive.',
  forest: 'Something is glowing further in.',
  crossing: 'The water is calm enough to cross.',
  mountain: 'The path keeps going up.',
  transition: 'Keep walking down.',
  parkingLot: '',
}
