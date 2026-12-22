/**
 * CREDITS — shown after the ending and from the title menu.
 */

export interface CreditSection {
  heading: string
  lines: string[]
}

export const CREDITS: CreditSection[] = [
  { heading: 'The Cheetah & The Peach', lines: ['A Little Journey Back to the Beginning'] },
  // {her} and {me} are replaced with the display names in characters.ts.
  { heading: 'Starring', lines: ['{her}', '{me}', 'Biscuit and Comet'] },
  { heading: 'Made by', lines: ['sarin'] },
  { heading: 'Built with', lines: ['React Three Fiber', 'three.js', 'TypeScript', 'the Web Audio API', 'a great deal of snow'] },
  { heading: 'Trees', lines: ['Quaternius (CC0)'] },
  { heading: 'Scanned ground, rock and ferns', lines: ['Poly Haven (CC0)'] },
  { heading: '', lines: ['Thank you for walking this far.'] },
]

/** The very last thing on screen. */
export const CREDITS_SIGNOFF = 'The beginning was waiting for them all along.'
