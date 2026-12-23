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
  town: { title: 'Ty Warner Park', subtitle: 'every path, and the big hill above it' },
  stormRoad: { title: 'LIBERTY PARK.', subtitle: 'TOTAL FUCKING DARKNESS.' },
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
export const OPENING_LINE = 'When the middle of life grows strained and uncertain, quiet places still remember how to hold her.'

/** The first level: home out of the storm, and cinnamon toast. */
export const CABIN_LINES = {
  home: 'Out of the storm, at least for tonight. Let the noise stay outside.',
  hungry: 'Everything strained can wait a minute. Make something warm — cinnamon toast.',
  toasting: 'Even when the days feel uncertain, the small rituals still hold.',
  ready: 'Warm and golden. Enough for tonight.',
  carry: 'Over by the fire, before the quiet slips away.',
  first: 'Butter, sugar, cinnamon. One simple thing that still tastes steady.',
  last: 'Warm hands by the fire. A steadier breath, just for tonight…',
}

/** Held on the black card between every chapter. */
export const INTERSTITIAL_LINE = 'Just how you are'

/** Stark fade-to-black card shown when entering or leaving Nick's Liberty Park level. */
export const LIBERTY_PARK_INTERSTITIAL = 'LIBERTY PARK. TOTAL FUCKING DARKNESS.'

export interface SweetLoadingMessage {
  from: string
  text: string
}

export const SWEET_LOADING_MESSAGES: SweetLoadingMessage[] = [
  {
    from: 'Mari',
    text: 'oh my, angel angel angel. you take care of me and i will always take care of you',
  },
  {
    from: 'Nick',
    text: 'my little light',
  },
  {
    from: 'Mari',
    text: 'your brain is so fascinating',
  },
  {
    from: 'Mari',
    text: 'you are so fucking magical.',
  },
  {
    from: 'Mari',
    text: 'kiss at lunch?',
  },
  {
    from: 'Nick',
    text: 'just how you are. imperfections and all.',
  },
  {
    from: 'Nick',
    text: 'always right behind you, cheetah.',
  },
  {
    from: 'Nick',
    text: 'just how you are. every piece of you.',
  },
  {
    from: 'Mari',
    text: 'walking around Liberty Park until the streetlights came on and neither of us wanted to go inside',
  },
  {
    from: 'Nick',
    text: 'still thinking about that first night in the Westmont Jewel parking lot, waiting just to hear your laugh',
  },
  {
    from: 'Mari',
    text: 'you make the quietest places feel safe enough to breathe again',
  },
  {
    from: 'Nick',
    text: 'from the big hill at Ty Warner down every quiet sidewalk in Liberty Park, my hand is still right there',
  },
  {
    from: 'Mari',
    text: 'no matter how dark the road gets, you still look back to make sure i’m okay',
  },
  {
    from: 'Nick',
    text: 'two mugs cooling on the dash, rain on the windshield, our little world inside your car',
  },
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
  town: 'Explore Ty Warner Park, or climb the big hill.',
  stormRoad: 'Keep walking down the wet road through the fog.',
  afterRain: 'Three folded notes are glimmering along the water’s edge.',
  signalDecay: 'Three sectors of the memory are still corrupted: the vortex, the pad, the archive.',
  forest: 'Something is glowing further in.',
  crossing: 'The water is calm enough to cross.',
  mountain: 'The path keeps going up.',
  transition: 'Keep walking down.',
  parkingLot: '',
}
